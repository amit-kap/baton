//! Backfill: rebuild the run log and the Needs input log for history that
//! happened before logging existed. Runs come from the run folders, asks and
//! answers from each project's `backlog.md` history on `main`. Safe to run
//! twice: it only adds what is missing, and never touches live lines.

use crate::asks::{self, AskLine, Change};
use crate::runlog::{self, Entry, RunRecord};
use crate::runner;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

/// How many lines a backfill added.
#[derive(Serialize, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub runs: usize,
    pub asks: usize,
    pub resolved: usize,
}

/// Add the missing run lines and Needs input lines. Unreadable things are skipped.
pub fn backfill(home: &Path, projects: &[PathBuf]) -> Summary {
    let mut summary = Summary::default();
    // Asks first: a run whose files do not say how it ended takes the reason from its ask.
    for path in projects {
        let (asks, resolved) = backfill_asks(home, path);
        summary.asks += asks;
        summary.resolved += resolved;
    }
    summary.runs = backfill_runs(home, projects);
    summary
}

// ------------------------------------------------------------------- runs

/// The trimmed stdout of `git -C dir args`, or None when git fails.
fn git(dir: &Path, args: &[&str]) -> Option<String> {
    let out = Command::new("git").arg("-C").arg(dir).args(args).output().ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).to_string())
}

/// Run id to commit hash for every `Baton-Run:` trailer on `main` (the newest commit wins).
fn run_commits(project: &Path) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let fmt = "--format=%x01%H%x09%(trailers:key=Baton-Run,valueonly,separator=%x2C)";
    for rec in git(project, &["log", "main", fmt]).unwrap_or_default().split('\u{1}') {
        let Some((hash, ids)) = rec.split_once('\t') else { continue };
        for id in ids.split(',').map(str::trim).filter(|i| !i.is_empty()) {
            map.entry(id.to_string()).or_insert_with(|| hash.trim().to_string());
        }
    }
    map
}

/// Modified time of `path` in Unix seconds.
fn mtime(path: &Path) -> Option<i64> {
    let t = fs::metadata(path).ok()?.modified().ok()?;
    Some(t.duration_since(std::time::UNIX_EPOCH).ok()?.as_secs() as i64)
}

fn mtime_ms(path: &Path) -> Option<u128> {
    let t = fs::metadata(path).ok()?.modified().ok()?;
    Some(t.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis())
}

/// Sub-folders of `dir`, sorted by name.
fn subdirs(dir: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect();
    v.sort();
    v
}

fn name_of(p: &Path) -> String {
    p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default()
}

/// The model family in an agent model name, or "".
fn family(agent_model: &str) -> &'static str {
    let m = agent_model.to_lowercase();
    ["opus", "sonnet", "haiku", "fable"].into_iter().find(|f| m.contains(f)).unwrap_or("")
}

/// The record of one run folder, rebuilt from its files.
fn run_record(project: &str, item: &str, dir: &Path, commit: Option<&String>) -> RunRecord {
    let run_id = name_of(dir);
    let started_at = run_id.split('-').next().and_then(|n| n.parse::<i64>().ok()).unwrap_or(0);
    let newest = fs::read_dir(dir).into_iter().flatten().flatten().filter_map(|e| mtime(&e.path())).max();
    let mut rec = RunRecord {
        v: runlog::V,
        project: project.to_string(),
        at: newest.unwrap_or(started_at),
        item: item.to_uppercase(),
        item_type: runlog::prompt_type(dir),
        run_id,
        started_at,
        backfilled: true,
        ..Default::default()
    };

    let events = dir.join("events.ndjson");
    let has_events = events.is_file();
    let mut result = runner::AgentResult::default();
    if has_events {
        for line in fs::read_to_string(&events).unwrap_or_default().lines() {
            runner::read_event(line, &mut result, &mut |_| {});
        }
        let st = &result.stats;
        rec.agent_model = st.model.clone();
        rec.model = family(st.model.as_deref().unwrap_or("")).to_string();
        rec.cost_usd = st.cost_usd;
        rec.turns = st.turns;
        rec.input_tokens = st.input_tokens;
        rec.output_tokens = st.output_tokens;
        rec.cache_read_tokens = st.cache_read_tokens;
        rec.cache_creation_tokens = st.cache_creation_tokens;
        rec.tool_calls = st.tool_calls;
        rec.denied = st.denied;
        // No time per line: the agent phase is the prompt written to the last event.
        if let (Some(end), Some(start)) = (mtime_ms(&events), mtime_ms(&dir.join("prompt.md"))) {
            if end >= start {
                rec.phase_ms.insert("agent".into(), (end - start) as u64);
            }
        }
    }

    // `null` in verdict.json means the agent gave none.
    let verdict: Option<runner::Verdict> =
        fs::read_to_string(dir.join("verdict.json")).ok().and_then(|t| serde_json::from_str(&t).ok());
    rec.verdict = verdict.as_ref().map(|v| v.status.clone());

    let (outcome, reason, detail) = if !has_events && dir.join("install.log").is_file() {
        ("needs_input", "install_failed", runner::tail(&dir.join("install.log"), 3))
    } else if let Some(hash) = commit {
        rec.commit = Some(hash.clone());
        ("done", "done", String::new())
    } else if has_events && verdict.is_none() {
        if result.limited {
            ("interrupted", "usage_limit", String::new())
        } else {
            ("interrupted", "no_verdict", result.problem.clone().unwrap_or_default())
        }
    } else if let Some(v) = verdict.as_ref().filter(|v| v.status == "needs_input" || v.status == "failed") {
        ("needs_input", "agent_asked", v.question.clone())
    } else if verdict.as_ref().is_some_and(|v| v.status == "done") && dir.join("verify.log").is_file() {
        ("needs_input", "verify_failed", runner::tail(&dir.join("verify.log"), 3))
    } else {
        ("needs_input", "unknown", String::new())
    };
    rec.outcome = outcome.into();
    rec.reason = reason.into();
    rec.detail = runlog::truncate(&detail, 500);
    rec
}

/// A run that stopped short of an answer the files can show (the guard, a
/// conflict, no change): its ask, written within 10 minutes of the run's last
/// file, gives the reason and the question.
fn reason_from_ask(rec: &mut RunRecord, asked: &[asks::Ask]) {
    let ask = asked
        .iter()
        .filter(|a| a.project == rec.project && a.item.eq_ignore_ascii_case(&rec.item))
        .filter(|a| a.at >= rec.started_at && a.at <= rec.at + 600)
        .min_by_key(|a| (a.at - rec.at).abs());
    let Some(ask) = ask else { return };
    rec.reason = match ask.cause.as_str() {
        "crash" => "no_verdict",
        "agent_question" | "env_blocked" => "agent_asked",
        other => other,
    }
    .to_string();
    rec.detail = runlog::truncate(&ask.question, 500);
}

/// Add a run line for every run folder the log does not know yet; returns how many.
fn backfill_runs(home: &Path, projects: &[PathBuf]) -> usize {
    let known: HashSet<String> = runlog::read(home)
        .into_iter()
        .filter_map(|e| match e {
            Entry::Run(r) => Some(r.run_id),
            _ => None,
        })
        .collect();
    let asked: Vec<asks::Ask> = asks::read(home)
        .into_iter()
        .filter_map(|l| match l {
            AskLine::Ask(a) => Some(a),
            _ => None,
        })
        .collect();
    let mut commits: HashMap<String, HashMap<String, String>> = HashMap::new();
    let mut found = Vec::new();
    for pdir in subdirs(&home.join("runs")) {
        let project = name_of(&pdir);
        for idir in subdirs(&pdir) {
            for rdir in subdirs(&idir) {
                if known.contains(&name_of(&rdir)) {
                    continue;
                }
                let map = commits.entry(project.clone()).or_insert_with(|| {
                    match projects.iter().find(|p| name_of(p) == project) {
                        Some(path) => run_commits(path),
                        None => HashMap::new(),
                    }
                });
                let hash = map.get(&name_of(&rdir));
                let mut rec = run_record(&project, &name_of(&idir), &rdir, hash);
                if rec.reason == "unknown" {
                    reason_from_ask(&mut rec, &asked);
                }
                found.push(rec);
            }
        }
    }
    found.sort_by_key(|r| r.started_at);
    for r in &found {
        runlog::append(home, &Entry::Run(r.clone()));
    }
    found.len()
}

// ------------------------------------------------------------ needs input

/// The Needs input lines a backlog history implies. Each revision is
/// (commit time, commit subject, backlog.md, changelog.md), oldest first.
/// Every line is marked `backfilled`; asks still open at the end get no `resolved` line.
fn replay(project: &str, revisions: &[(i64, String, String, String)]) -> Vec<AskLine> {
    let mut out = Vec::new();
    let mut open: HashMap<String, asks::Ask> = HashMap::new();
    let mut before = "";
    for (at, subject, backlog, changelog) in revisions {
        for change in asks::diff(before, backlog, changelog) {
            match change {
                Change::Ask { item, question } => {
                    let ask = asks::Ask {
                        v: runlog::V,
                        project: project.to_string(),
                        at: *at,
                        item: item.clone(),
                        cause: asks::cause_from_question(&question).to_string(),
                        question,
                        backfilled: true,
                        ..Default::default()
                    };
                    open.insert(item.to_uppercase(), ask.clone());
                    out.push(AskLine::Ask(ask));
                }
                Change::Resolved { item, how, answer } => {
                    let app = format!("{item}: answered (Baton)").eq_ignore_ascii_case(subject.trim());
                    let how = if app { "answered_in_app" } else { how };
                    let ask = open.remove(&item.to_uppercase());
                    let mut line = asks::resolve_line(project, &item, how, &answer, ask.as_ref(), *at);
                    line.backfilled = true;
                    out.push(AskLine::Resolved(line));
                }
            }
        }
        before = backlog;
    }
    out
}

/// The line's kind, item (upper-cased) and time: the key that makes a backfill repeatable.
fn key(line: &AskLine) -> (&'static str, String, i64) {
    match line {
        AskLine::Ask(a) => ("ask", a.item.to_uppercase(), a.at),
        AskLine::Resolved(r) => ("resolved", r.item.to_uppercase(), r.at),
    }
}

/// Every `backlog.md` revision on `main`, oldest first, with its files.
fn revisions(path: &Path) -> Vec<(i64, String, String, String)> {
    let log = git(path, &["log", "main", "--first-parent", "--reverse", "--format=%H%x09%ct%x09%s", "--", "backlog.md"]).unwrap_or_default();
    let mut out = Vec::new();
    for l in log.lines() {
        let mut p = l.splitn(3, '\t');
        let (Some(hash), Some(ct), subject) = (p.next(), p.next().and_then(|c| c.parse::<i64>().ok()), p.next().unwrap_or("")) else { continue };
        let show = |f: &str| git(path, &["show", &format!("{hash}:{f}")]).unwrap_or_default();
        out.push((ct, subject.to_string(), show("backlog.md"), show("changelog.md")));
    }
    out
}

/// Add the missing ask and resolved lines of one project; returns (asks, resolved).
fn backfill_asks(home: &Path, path: &Path) -> (usize, usize) {
    let project = name_of(path);
    let existing = asks::read(home);
    let (mut cutoff, mut skip) = (None::<i64>, HashSet::new());
    for line in &existing {
        let (name, at, filled) = match line {
            AskLine::Ask(a) => (&a.project, a.at, a.backfilled),
            AskLine::Resolved(r) => (&r.project, r.at, r.backfilled),
        };
        if *name != project {
            continue;
        }
        if filled {
            skip.insert(key(line));
        } else {
            cutoff = Some(cutoff.map_or(at, |c: i64| c.min(at)));
        }
    }
    let (mut asked, mut resolved) = (0, 0);
    for line in replay(&project, &revisions(path)) {
        let at = key(&line).2;
        if cutoff.is_some_and(|c| at >= c) || skip.contains(&key(&line)) {
            continue;
        }
        match line {
            AskLine::Ask(_) => asked += 1,
            AskLine::Resolved(_) => resolved += 1,
        }
        asks::append(home, &line);
    }
    (asked, resolved)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;

    fn sh(dir: &Path, cmd: &str) {
        assert!(Command::new("/bin/sh").args(["-c", cmd]).current_dir(dir).status().unwrap().success(), "{cmd}");
    }

    fn board(open: &str, needs: &str) -> String {
        format!("## Open items\n{open}\n## Needs input\n{needs}\n## Parked\n")
    }

    const ASKING: &str = "- [ ] **A1** `feat` one\n  - Question: Red or blue?\n";

    fn rev(at: i64, subject: &str, backlog: String) -> (i64, String, String, String) {
        (at, subject.into(), backlog, String::new())
    }

    #[test]
    fn replay_answered_in_app_has_a_wait() {
        let r = replay(
            "demo",
            &[
                rev(100, "init", board("- [ ] **A1** `feat` one\n", "")),
                rev(200, "A1: needs input", board("", ASKING)),
                rev(260, "A1: answered (Baton)", board("- [ ] **A1** `feat` one\n  - Answer: Blue\n", "")),
            ],
        );
        assert_eq!(r.len(), 2);
        let AskLine::Ask(a) = &r[0] else { panic!("{r:?}") };
        assert_eq!((a.at, a.cause.as_str(), a.question.as_str(), a.backfilled), (200, "agent_question", "Red or blue?", true));
        let AskLine::Resolved(x) = &r[1] else { panic!("{r:?}") };
        assert_eq!((x.how.as_str(), x.answer.as_str(), x.ask_at, x.wait_secs, x.backfilled), ("answered_in_app", "Blue", Some(200), Some(60), true));
    }

    #[test]
    fn replay_removed_by_hand_and_still_open() {
        let r = replay(
            "demo",
            &[
                rev(10, "x", board("", ASKING)),
                rev(20, "tidy", board("", "")),
                rev(30, "y", board("", "- [ ] **B1** `fix` two\n  - Question: Verify failed (exit 1): boom\n")),
            ],
        );
        let kinds: Vec<_> = r.iter().map(|l| match l {
            AskLine::Ask(a) => format!("ask {} {}", a.item, a.cause),
            AskLine::Resolved(x) => format!("resolved {} {} {:?}", x.item, x.how, x.wait_secs),
        }).collect();
        assert_eq!(kinds, vec!["ask A1 agent_question", "resolved A1 removed_by_hand Some(10)", "ask B1 verify_failed"]);
    }

    #[test]
    fn end_to_end_and_repeatable() {
        let tmp = tempfile::tempdir().unwrap();
        let project = tmp.path().join("projects/demo");
        fs::create_dir_all(&project).unwrap();
        sh(&project, "git init -q -b main && git config user.name T && git config user.email t@e");
        let commit = |msg: &str, backlog: String, date: &str| {
            fs::write(project.join("backlog.md"), backlog).unwrap();
            fs::write(project.join("changelog.md"), "# Changelog\n").unwrap();
            sh(&project, &format!("git add -A && GIT_COMMITTER_DATE='{date}' git commit -q --date='{date}' -m '{msg}'"));
        };
        commit("init", board("- [ ] **A1** `feat` one\n", ""), "2026-01-01T10:00:00");
        commit("A1: needs input", board("", ASKING), "2026-01-01T11:00:00");
        commit("A1: answered (Baton)", board("- [ ] **A1** `feat` one\n  - Answer: Blue\n", ""), "2026-01-01T12:00:00");
        fs::write(project.join("work.txt"), "x").unwrap();
        sh(&project, "git add -A && git commit -qm 'A2: done\n\nBaton-Item: A2\nBaton-Run: 1700000300-3'");

        let home = tmp.path().join("home");
        let runs = home.join("runs/demo");
        // 1: install only.
        let d = runs.join("a1/1700000100-1");
        fs::create_dir_all(&d).unwrap();
        fs::write(d.join("install.log"), "a\nb\nc\nd\n").unwrap();
        // 2: events with a result and a needs_input verdict.
        let d = runs.join("a1/1700000200-2");
        fs::create_dir_all(&d).unwrap();
        fs::write(d.join("prompt.md"), "Backlog item A1 (`feat`):\n\np").unwrap();
        fs::write(
            d.join("events.ndjson"),
            "{\"type\":\"system\",\"subtype\":\"init\",\"model\":\"claude-opus-4-7\"}\n\
             {\"type\":\"result\",\"subtype\":\"success\",\"is_error\":false,\"total_cost_usd\":0.5,\"num_turns\":3,\"structured_output\":{\"status\":\"needs_input\",\"question\":\"Red or blue?\"}}\n",
        )
        .unwrap();
        fs::write(d.join("verdict.json"), r#"{"status":"needs_input","summary":"","question":"Red or blue?","options":[]}"#).unwrap();
        // 3: a commit on main carries its run id.
        let d = runs.join("a2/1700000300-3");
        fs::create_dir_all(&d).unwrap();
        fs::write(d.join("events.ndjson"), "{\"type\":\"result\",\"subtype\":\"success\",\"structured_output\":{\"status\":\"done\"}}\n").unwrap();
        fs::write(d.join("verdict.json"), "null").unwrap();

        let s = backfill(&home, &[project.clone()]);
        assert_eq!(s, Summary { runs: 3, asks: 1, resolved: 1 });

        let runs: BTreeMap<String, RunRecord> = runlog::read(&home)
            .into_iter()
            .filter_map(|e| match e {
                Entry::Run(r) => Some((r.run_id.clone(), r)),
                _ => None,
            })
            .collect();
        let r1 = &runs["1700000100-1"];
        assert_eq!((r1.outcome.as_str(), r1.reason.as_str(), r1.detail.as_str(), r1.item.as_str()), ("needs_input", "install_failed", "b\nc\nd", "A1"));
        let r2 = &runs["1700000200-2"];
        assert_eq!((r2.reason.as_str(), r2.detail.as_str(), r2.model.as_str(), r2.cost_usd, r2.turns), ("agent_asked", "Red or blue?", "opus", Some(0.5), Some(3)));
        assert_eq!(r2.verdict.as_deref(), Some("needs_input"));
        assert_eq!((r2.item_type.as_deref(), r1.item_type.as_deref()), (Some("feat"), None));
        assert!(r2.backfilled && r2.attempt == 0 && r2.started_at == 1700000200);
        let r3 = &runs["1700000300-3"];
        assert_eq!((r3.outcome.as_str(), r3.reason.as_str()), ("done", "done"));
        assert_eq!(r3.commit.as_deref().map(str::len), Some(40));

        let lines = asks::read(&home);
        assert_eq!(lines.len(), 2);
        assert!(matches!(&lines[1], AskLine::Resolved(x) if x.how == "answered_in_app" && x.wait_secs == Some(3600)));

        let (runs_before, asks_before) = (fs::read(home.join("runs.jsonl")).unwrap(), fs::read(home.join("needs-input.jsonl")).unwrap());
        assert_eq!(backfill(&home, &[project]), Summary::default());
        assert_eq!(fs::read(home.join("runs.jsonl")).unwrap(), runs_before);
        assert_eq!(fs::read(home.join("needs-input.jsonl")).unwrap(), asks_before);
    }

    /// Prints what a backfill of the real history finds; run by hand.
    #[test]
    #[ignore]
    fn real_history() {
        let Some(real) = std::env::var_os("HOME").map(|h| PathBuf::from(h).join("Library/Application Support/Baton/runs")) else { return };
        let projects: Vec<PathBuf> =
            ["/Users/amitka/Personal/Projects/baton", "/Users/amitka/Personal/Projects/duet"].iter().map(PathBuf::from).filter(|p| p.is_dir()).collect();
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path().join("home");
        fs::create_dir_all(&home).unwrap();
        assert!(Command::new("cp").arg("-Rp").arg(&real).arg(home.join("runs")).status().unwrap().success());
        let s = backfill(&home, &projects);
        eprintln!("summary: {}", serde_json::to_string(&s).unwrap());
        for p in &projects {
            let name = name_of(p);
            eprintln!("== {name}");
            let mut by_reason: BTreeMap<String, usize> = BTreeMap::new();
            for e in runlog::read(&home) {
                if let Entry::Run(r) = e {
                    if r.project == name {
                        *by_reason.entry(format!("{}/{}", r.outcome, r.reason)).or_default() += 1;
                    }
                }
            }
            eprintln!("runs by reason: {by_reason:?}");
            let lines = asks::read(&home);
            let (mut causes, mut hows): (BTreeMap<String, usize>, BTreeMap<String, usize>) = Default::default();
            for l in &lines {
                match l {
                    AskLine::Ask(a) if a.project == name => *causes.entry(a.cause.clone()).or_default() += 1,
                    AskLine::Resolved(x) if x.project == name => *hows.entry(x.how.clone()).or_default() += 1,
                    _ => {}
                }
            }
            eprintln!("asks by cause: {causes:?}");
            eprintln!("resolved by how: {hows:?}");
            let open: Vec<String> = asks::open_asks(&lines, &name).into_iter().map(|a| a.item).collect();
            eprintln!("still open: {open:?}");
        }
        // The hand count of 2026-12-06 (the run-log plan, step 3; see the L1 changelog line).
        let lines = asks::read(&home);
        let asks_of = |name: &str| lines.iter().filter(|l| matches!(l, AskLine::Ask(a) if a.project == name)).count();
        assert_eq!((asks_of("baton"), asks_of("duet")), (6, 14));
        let env = lines.iter().filter(|l| matches!(l, AskLine::Ask(a) if a.cause == "install_failed" || a.cause == "env_blocked")).count();
        assert_eq!(env, 15);
        assert!(lines.iter().any(|l| matches!(l, AskLine::Resolved(r) if r.project == "baton" && r.item == "D2" && r.how == "obsolete")));
        let open: Vec<String> = asks::open_asks(&lines, "duet").into_iter().map(|a| a.item).collect();
        assert_eq!(open, ["C27"]);
        assert!(!runlog::read(&home).iter().any(|e| matches!(e, Entry::Run(r) if r.reason == "unknown")), "every run has a reason");
        assert_eq!(backfill(&home, &projects).runs + backfill(&home, &projects).asks, 0, "a second run adds nothing");
        // The Stats view's numbers over the same real history.
        for project in [Some("baton"), Some("duet"), None] {
            let st = crate::stats::stats(&home, project, None, runlog::now());
            eprintln!("stats {project:?}: done {} run {} firstTry {:?} needsPer10 {:?} median {:?} cost/item {:?} causes {} questions {} models {} phases {}",
                st.items_done, st.items_run, st.first_try, st.needs_per10, st.median_item_secs, st.cost_per_item,
                st.needs_by_cause.len(), st.questions.len(), st.by_model.len(), st.phases.len());
            assert!(st.items_run > 0 && !st.questions.is_empty());
        }
        eprintln!("proposals: {:?}", crate::proposals::proposals(&home, None));
    }
}
