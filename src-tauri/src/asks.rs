//! The Needs you log: `<home>/needs-input.jsonl`, one JSON object per line.
//! An `ask` line is written when a card gains an unanswered `Question:`, a `resolved`
//! line when it leaves (answered in the app, or changed by hand outside it).
//! The reconciler that finds hand edits is a pure function of backlog texts.

use crate::bookkeeping::{self, Place};
use crate::runlog;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum AskLine {
    Ask(Ask),
    Resolved(Resolved),
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Ask {
    pub v: u32,
    /// The project folder name.
    pub project: String,
    /// Unix seconds.
    pub at: i64,
    pub item: String,
    /// `agent_question` | `verify_failed` | `install_failed` | `guard` | `conflict`
    /// | `crash` | `no_change` | `main_moved` | `env_blocked`.
    pub cause: String,
    pub question: String,
    pub options: Vec<String>,
    pub run_id: Option<String>,
    pub model: Option<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub backfilled: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Resolved {
    pub v: u32,
    pub project: String,
    pub at: i64,
    pub item: String,
    /// `answered_in_app` | `answered_by_hand` | `edited_by_hand` | `parked` | `done_by_hand`
    /// | `obsolete` | `removed_by_hand`.
    pub how: String,
    pub answer: String,
    /// When the ask was written, and the seconds between ask and resolution.
    pub ask_at: Option<i64>,
    pub wait_secs: Option<i64>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub backfilled: bool,
}

fn file(home: &Path) -> PathBuf {
    home.join("needs-input.jsonl")
}

/// Append one line to the Needs you log.
pub fn append(home: &Path, line: &AskLine) {
    runlog::append_line(&file(home), line);
}

/// Every readable line of the Needs you log.
pub fn read(home: &Path) -> Vec<AskLine> {
    runlog::read_lines(&file(home))
}

/// The asks of `project` still waiting: per item (any case), the latest ask
/// with no `resolved` line after it. A newer ask of the same item supersedes an older one.
pub fn open_asks(lines: &[AskLine], project: &str) -> Vec<Ask> {
    let mut open: Vec<Ask> = Vec::new();
    for line in lines {
        match line {
            AskLine::Ask(a) if a.project == project => {
                open.retain(|o| !o.item.eq_ignore_ascii_case(&a.item));
                open.push(a.clone());
            }
            AskLine::Resolved(r) if r.project == project => open.retain(|o| !o.item.eq_ignore_ascii_case(&r.item)),
            _ => {}
        }
    }
    open
}

/// A `resolved` line, with the ask's time and the wait filled in when the ask is known.
pub fn resolve_line(project: &str, item: &str, how: &str, answer: &str, open: Option<&Ask>, at: i64) -> Resolved {
    Resolved {
        v: runlog::V,
        project: project.to_string(),
        at,
        item: item.to_string(),
        how: how.to_string(),
        answer: answer.to_string(),
        ask_at: open.map(|a| a.at),
        wait_secs: open.map(|a| at - a.at),
        backfilled: false,
    }
}

/// The cause of an ask, from its question text. First match wins.
pub fn cause_from_question(q: &str) -> &'static str {
    let q = q.to_lowercase();
    let has = |s: &str| q.contains(s);
    if has("install failed") {
        "install_failed"
    } else if has("verify failed") {
        "verify_failed"
    } else if has("conflicts") {
        "conflict"
    } else if has("merge it by hand") {
        "guard"
    } else if has("failed twice") || has("could not finish") {
        "crash"
    } else if has("denied") || has("couldn't open") || has("could not open") || has("permission") {
        "env_blocked"
    } else {
        "agent_question"
    }
}

// ------------------------------------------------------------- reconciler

/// How an item that stopped waiting ended up, and the answer text if it has one.
pub fn classify(id: &str, after_backlog: &str, changelog: &str) -> (&'static str, String) {
    match bookkeeping::where_is(after_backlog, id) {
        Some((Place::Parked, _)) => ("parked", String::new()),
        Some((_, item)) => {
            let answer = last_answer(&item);
            (if answer.is_empty() { "edited_by_hand" } else { "answered_by_hand" }, answer)
        }
        None => {
            let needle = format!("**{}**", id.trim().to_lowercase());
            let entry = changelog
                .lines()
                .filter(|l| l.starts_with("- ") || l.starts_with("* "))
                .find(|l| l.to_lowercase().contains(&needle));
            match entry {
                Some(l) => {
                    let l = l.to_lowercase();
                    if l.contains("dropped") || l.contains("not built") {
                        ("obsolete", String::new())
                    } else {
                        ("done_by_hand", String::new())
                    }
                }
                None => ("removed_by_hand", String::new()),
            }
        }
    }
}

/// The last `Answer:` line that comes after the last `Question:` line ("" if none).
fn last_answer(item: &bookkeeping::Item) -> String {
    let t = |l: &String| l.trim().to_string();
    let q = item.extra.iter().rposition(|l| t(l).starts_with("Question:"));
    let from = q.map(|i| i + 1).unwrap_or(0);
    item.extra[from..].iter().rev().find_map(|l| t(l).strip_prefix("Answer:").map(|a| a.trim().to_string())).unwrap_or_default()
}

/// A change waiting between two versions of the backlog.
#[derive(Debug, Clone, PartialEq)]
pub enum Change {
    Ask { item: String, question: String },
    Resolved { item: String, how: &'static str, answer: String },
}

/// Cards that arrived waiting or got a new question (`Ask`, in `after`'s order),
/// then cards that left it (`Resolved`, in `before`'s order).
pub fn diff(before: &str, after: &str, changelog: &str) -> Vec<Change> {
    let was = bookkeeping::needs_input_items(before);
    let now = bookkeeping::needs_input_items(after);
    let mut out = Vec::new();
    for (id, q) in &now {
        let same = was.iter().any(|(b, bq)| b.eq_ignore_ascii_case(id) && bq == q);
        if !same {
            out.push(Change::Ask { item: id.clone(), question: q.clone() });
        }
    }
    for (id, _) in &was {
        if !now.iter().any(|(n, _)| n.eq_ignore_ascii_case(id)) {
            let (how, answer) = classify(id, after, changelog);
            out.push(Change::Resolved { item: id.clone(), how, answer });
        }
    }
    out
}

/// For each open ask whose card is no longer waiting: the ask, how it was resolved, the answer.
pub fn reconcile(open: &[Ask], after: &str, changelog: &str) -> Vec<(Ask, &'static str, String)> {
    let now = bookkeeping::needs_input_items(after);
    open.iter()
        .filter(|a| !now.iter().any(|(id, _)| id.eq_ignore_ascii_case(&a.item)))
        .map(|a| {
            let (how, answer) = classify(&a.item, after, changelog);
            (a.clone(), how, answer)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const NEEDS: &str = "## Open items\n- **T2** two\n- **T1** `feat` one\n  Question: Red or blue?\n\n## Parked\n";
    const LOG: &str = "# Changelog\n\n- **T11** `fix` Fixed it. abc1234\n- **T12** `feat` Dropped: not wanted.\n";

    fn ask(item: &str, at: i64) -> Ask {
        Ask { v: runlog::V, project: "demo".into(), at, item: item.into(), cause: "agent_question".into(), question: "q".into(), ..Default::default() }
    }

    fn resolved(item: &str, at: i64) -> Resolved {
        resolve_line("demo", item, "answered_in_app", "x", None, at)
    }

    #[test]
    fn lines_round_trip_and_skip_bad_ones() {
        let dir = tempfile::tempdir().unwrap();
        let a = AskLine::Ask(Ask { options: vec!["Red".into(), "Blue".into()], run_id: Some("r1".into()), ..ask("T1", 5) });
        let r = AskLine::Resolved(resolved("T1", 9));
        append(dir.path(), &a);
        append(dir.path(), &r);
        assert_eq!(read(dir.path()), vec![a, r]);
        let text = std::fs::read_to_string(dir.path().join("needs-input.jsonl")).unwrap();
        assert!(text.lines().next().unwrap().starts_with(r#"{"kind":"ask","v":1,"#), "{text}");
        assert!(text.lines().nth(1).unwrap().starts_with(r#"{"kind":"resolved","v":1,"#), "{text}");
        assert!(!text.contains("backfilled"), "{text}");
    }

    #[test]
    fn open_asks_drop_resolved_and_superseded() {
        let lines = vec![
            AskLine::Ask(ask("T1", 1)),
            AskLine::Resolved(resolved("t1", 2)),
            AskLine::Ask(ask("T2", 3)),
            AskLine::Ask(Ask { question: "newer".into(), ..ask("t2", 4) }),
            AskLine::Ask(ask("T3", 5)),
            AskLine::Ask(Ask { project: "other".into(), ..ask("T4", 6) }),
        ];
        let open = open_asks(&lines, "demo");
        let got: Vec<(&str, &str)> = open.iter().map(|a| (a.item.as_str(), a.question.as_str())).collect();
        assert_eq!(got, vec![("t2", "newer"), ("T3", "q")]);
    }

    #[test]
    fn resolve_line_fills_the_wait() {
        let r = resolve_line("demo", "T1", "parked", "", Some(&ask("T1", 100)), 160);
        assert_eq!((r.ask_at, r.wait_secs), (Some(100), Some(60)));
        let r = resolve_line("demo", "T1", "parked", "", None, 160);
        assert_eq!((r.ask_at, r.wait_secs), (None, None));
    }

    #[test]
    fn cause_comes_from_the_question() {
        for (q, want) in [
            ("Install failed: boom", "install_failed"),
            ("Verify failed (exit 1): x", "verify_failed"),
            ("The work conflicts with newer changes on main.", "conflict"),
            ("touches package.json. Merge it by hand if that is intended.", "guard"),
            ("The run failed twice: x", "crash"),
            ("The agent could not finish: x", "crash"),
            ("Permission denied", "env_blocked"),
            ("I couldn't open the file", "env_blocked"),
            ("Could not open it", "env_blocked"),
            ("Red or blue?", "agent_question"),
            ("Install failed: permission denied", "install_failed"),
        ] {
            assert_eq!(cause_from_question(q), want, "{q}");
        }
    }

    #[test]
    fn edited_by_hand_takes_the_answer_after_the_last_question() {
        let after = "## Open items\n- **T1** one\n  Answer: old\n  Question: q2\n  Answer: Green\n";
        assert_eq!(classify("T1", after, ""), ("answered_by_hand", "Green".to_string()));
        let none = "## Open items\n- **T1** one\n  Question: q2\n";
        assert_eq!(classify("t1", none, ""), ("edited_by_hand", String::new()));
        let stale = "## Open items\n- **T1** one\n  Answer: old\n  Question: q2\n";
        assert_eq!(classify("T1", stale, "").1, "");
    }

    #[test]
    fn parked_is_parked() {
        let after = "## Open items\n\n## Parked\n- **T1** one\n";
        assert_eq!(classify("T1", after, ""), ("parked", String::new()));
    }

    #[test]
    fn done_by_hand_is_in_the_changelog() {
        assert_eq!(classify("T11", "## Open items\n", LOG), ("done_by_hand", String::new()));
        assert_eq!(classify("t11", "## Open items\n", LOG).0, "done_by_hand");
    }

    #[test]
    fn obsolete_is_dropped_in_the_changelog() {
        assert_eq!(classify("T12", "## Open items\n", LOG), ("obsolete", String::new()));
        let log = "- **T13** not built: replaced by T11\n";
        assert_eq!(classify("T13", "", log).0, "obsolete");
    }

    #[test]
    fn removed_by_hand_is_gone_everywhere() {
        assert_eq!(classify("T99", "## Open items\n", LOG), ("removed_by_hand", String::new()));
        // Only a top-level bullet counts.
        assert_eq!(classify("T11", "", "  - **T11** nested\n").0, "removed_by_hand");
    }

    #[test]
    fn diff_finds_one_ask_and_one_resolution() {
        let after = "## Open items\n- **T1** `feat` one\n  Question: Red or blue?\n  Answer: Blue\n- **T2** two\n  Question: Which?\n\n## Parked\n";
        let changes = diff(NEEDS, after, "");
        assert_eq!(
            changes,
            vec![
                Change::Ask { item: "T2".into(), question: "Which?".into() },
                Change::Resolved { item: "T1".into(), how: "answered_by_hand", answer: "Blue".into() },
            ]
        );
        assert!(diff(NEEDS, NEEDS, "").is_empty());
        let asked_again = NEEDS.replace("Red or blue?", "Green?");
        assert_eq!(diff(NEEDS, &asked_again, ""), vec![Change::Ask { item: "T1".into(), question: "Green?".into() }]);
    }

    #[test]
    fn a_second_question_after_an_answer_is_a_new_ask() {
        let answered = "## Open items\n- **T1** one\n  Question: q1\n  Answer: a\n";
        let again = "## Open items\n- **T1** one\n  Question: q1\n  Answer: a\n  Question: q2\n";
        let before = "## Open items\n- **T1** one\n  Question: q1\n";
        assert_eq!(diff(before, answered, ""), vec![Change::Resolved { item: "T1".into(), how: "answered_by_hand", answer: "a".into() }]);
        assert_eq!(diff(answered, again, ""), vec![Change::Ask { item: "T1".into(), question: "q2".into() }]);
        // Both steps between two versions: the item waited before and waits after, on another question.
        assert_eq!(diff(before, again, ""), vec![Change::Ask { item: "T1".into(), question: "q2".into() }]);
    }

    #[test]
    fn reconcile_leaves_items_still_waiting() {
        let open = vec![ask("T1", 1), ask("T2", 2)];
        // T1 is still waiting; T2 left for Parked.
        let after = "## Open items\n- **T1** one\n  Question: q\n\n## Parked\n- **T2** two\n";
        let got = reconcile(&open, after, "");
        assert_eq!(got.len(), 1);
        assert_eq!((got[0].0.item.as_str(), got[0].1), ("T2", "parked"));
    }
}
