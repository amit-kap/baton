//! Model proposals: what the run log says about which model fits which kind of item.
//! Runs are grouped by project, item type and model; a group that fails too often
//! proposes one model up, an Opus group that never fails and is rated well proposes
//! one down. Amit accepts or rejects each one; accepted rules are stored per project
//! in `<home>/model-rules/<project>.json` and go into the triage and Suggest prompts.
//! Fable is chosen by hand only: never a group, never a target.

use crate::asks::{self, AskLine};
use crate::ratings::{self, Ratings};
use crate::runlog::{self, Entry, RunRecord};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::{Path, PathBuf};

/// Runs a group needs before it can propose anything, and how many more a rejected one needs.
const MIN_RUNS: usize = 5;
/// The models a proposal may move between, cheapest first.
const LADDER: [&str; 3] = ["haiku", "sonnet", "opus"];
const UNTYPED: &str = "untyped";

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Proposal {
    pub project: String,
    pub item_type: String,
    pub from: String,
    pub to: String,
    pub runs: u32,
    pub failed: u32,
    pub avg_rating: Option<f64>,
    /// `<type>:<from>`: what a rejection or acceptance is remembered by.
    pub key: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Accepted {
    pub item_type: String,
    pub from: String,
    pub to: String,
    pub runs: u32,
    pub failed: u32,
    pub at: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Rejected {
    pub key: String,
    pub runs_at_reject: u32,
    pub at: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Rules {
    pub accepted: Vec<Accepted>,
    pub rejected: Vec<Rejected>,
}

pub fn rules_file(home: &Path, project: &str) -> PathBuf {
    home.join("model-rules").join(format!("{project}.json"))
}

pub fn read_rules(home: &Path, project: &str) -> Rules {
    fs::read_to_string(rules_file(home, project)).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

/// Record a decision. Accepting replaces an earlier rule for the same type and model and
/// forgets an earlier rejection; rejecting remembers how many runs the group had.
pub fn decide(rules: &mut Rules, p: &Proposal, accept: bool, at: i64) {
    rules.rejected.retain(|r| r.key != p.key);
    if accept {
        rules.accepted.retain(|a| !(a.item_type == p.item_type && a.from == p.from));
        rules.accepted.push(Accepted { item_type: p.item_type.clone(), from: p.from.clone(), to: p.to.clone(), runs: p.runs, failed: p.failed, at });
    } else {
        rules.rejected.push(Rejected { key: p.key.clone(), runs_at_reject: p.runs, at });
    }
}

fn one_up(model: &str) -> Option<&'static str> {
    LADDER.iter().position(|m| *m == model).and_then(|i| LADDER.get(i + 1)).copied()
}

fn one_down(model: &str) -> Option<&'static str> {
    // Only Opus moves down: Sonnet and Haiku are the cheap end of the rule.
    (model == "opus").then_some("sonnet")
}

/// The type of a run: its own line, else its prompt, else `untyped`.
fn type_of(home: &Path, r: &RunRecord, cache: &mut HashMap<String, Option<String>>) -> String {
    if let Some(t) = r.item_type.as_ref().filter(|t| !t.is_empty()) {
        return t.clone();
    }
    let dir = home.join("runs").join(&r.project).join(r.item.to_lowercase()).join(&r.run_id);
    cache.entry(dir.to_string_lossy().to_string()).or_insert_with(|| runlog::prompt_type(&dir)).clone().unwrap_or_else(|| UNTYPED.into())
}

#[derive(Default)]
struct Tally {
    runs: u32,
    failed: u32,
    scores: Vec<u8>,
}

/// Proposals for one project, or for every project in the run log; accepted, rejected and
/// not-yet-due ones left out.
pub fn proposals(home: &Path, project: Option<&str>) -> Vec<Proposal> {
    let runs: Vec<RunRecord> = runlog::read(home)
        .into_iter()
        .filter_map(|e| match e {
            Entry::Run(r) => Some(r),
            _ => None,
        })
        .filter(|r| project.is_none_or(|p| p == r.project))
        .filter(|r| r.reason != "usage_limit" && r.reason != "stopped" && r.outcome != "usage_limit" && r.outcome != "stopped")
        .filter(|r| LADDER.contains(&r.model.as_str()))
        .collect();
    let asked: Vec<asks::Ask> = asks::read(home)
        .into_iter()
        .filter_map(|l| match l {
            AskLine::Ask(a) => Some(a),
            _ => None,
        })
        .filter(|a| project.is_none_or(|p| p == a.project))
        .collect();

    let mut cache = HashMap::new();
    let mut ratings_of: HashMap<String, Ratings> = HashMap::new();
    // The run that finished each item, for the rating.
    let mut done_run: HashMap<(String, String), &str> = HashMap::new();
    for r in runs.iter().filter(|r| r.outcome == "done") {
        done_run.entry((r.project.clone(), r.item.to_lowercase())).or_insert(r.run_id.as_str());
    }

    let mut groups: BTreeMap<(String, String, String), Tally> = BTreeMap::new();
    for r in &runs {
        // The environment stopped it (install failed, a permission denied): the
        // model was not really tried, so the run counts neither way.
        let env = r.reason == "install_failed"
            || (r.reason == "agent_asked" && asked.iter().any(|a| a.run_id.as_deref() == Some(r.run_id.as_str()) && a.cause == "env_blocked"));
        if env {
            continue;
        }
        let t = groups.entry((r.project.clone(), type_of(home, r, &mut cache), r.model.clone())).or_default();
        t.runs += 1;
        let mut failed = r.outcome == "needs_input" || r.outcome == "error";
        if done_run.get(&(r.project.clone(), r.item.to_lowercase())) == Some(&r.run_id.as_str()) {
            let all = ratings_of.entry(r.project.clone()).or_insert_with(|| ratings::read(home, &r.project));
            if let Some(s) = ratings::find(all, &r.item).and_then(|x| x.score) {
                t.scores.push(s);
                failed |= s <= 2;
            }
        }
        t.failed += u32::from(failed);
    }

    let mut rules_of: HashMap<String, Rules> = HashMap::new();
    let mut out = Vec::new();
    for ((proj, ty, model), t) in groups {
        if (t.runs as usize) < MIN_RUNS {
            continue;
        }
        let avg = (!t.scores.is_empty()).then(|| t.scores.iter().map(|&s| f64::from(s)).sum::<f64>() / t.scores.len() as f64);
        let to = if t.failed * 10 > t.runs * 3 {
            one_up(&model)
        } else if t.failed == 0 && avg.is_some_and(|a| a >= 4.0) {
            one_down(&model)
        } else {
            None
        };
        let Some(to) = to else { continue };
        let key = format!("{ty}:{model}");
        let rules = rules_of.entry(proj.clone()).or_insert_with(|| read_rules(home, &proj));
        if rules.accepted.iter().any(|a| a.item_type == ty && a.from == model && a.to == to) {
            continue;
        }
        if rules.rejected.iter().any(|r| r.key == key && (t.runs as usize) < r.runs_at_reject as usize + MIN_RUNS) {
            continue;
        }
        out.push(Proposal { project: proj, item_type: ty, from: model, to: to.into(), runs: t.runs, failed: t.failed, avg_rating: avg, key });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::asks::Ask;
    use crate::ratings::Rating;

    /// One run line; `n` makes the item and run ID unique.
    fn run(home: &Path, project: &str, n: usize, ty: Option<&str>, model: &str, outcome: &str, reason: &str) {
        let rec = RunRecord {
            v: 1,
            project: project.into(),
            item: format!("I{n}"),
            item_type: ty.map(str::to_string),
            run_id: format!("{}-{n}", 1_700_000_000 + n),
            started_at: 1_700_000_000 + n as i64,
            at: 1_700_000_100 + n as i64,
            outcome: outcome.into(),
            reason: reason.into(),
            model: model.into(),
            ..Default::default()
        };
        runlog::append(home, &Entry::Run(rec));
    }

    fn many(home: &Path, ty: &str, model: &str, start: usize, done: usize, bad: usize) {
        for i in 0..done {
            run(home, "demo", start + i, Some(ty), model, "done", "done");
        }
        for i in 0..bad {
            run(home, "demo", start + done + i, Some(ty), model, "needs_input", "verify_failed");
        }
    }

    fn rate(home: &Path, project: &str, item: &str, score: u8) {
        let path = home.join("ratings").join(format!("{project}.json"));
        let mut all: Ratings = fs::read_to_string(&path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
        all.insert(item.into(), Rating { score: Some(score), at: 1, ..Default::default() });
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, serde_json::to_string(&all).unwrap()).unwrap();
    }

    #[test]
    fn up_when_over_30_percent_fail() {
        let t = tempfile::tempdir().unwrap();
        many(t.path(), "bug", "haiku", 0, 5, 4);
        let p = proposals(t.path(), Some("demo"));
        assert_eq!(p, vec![Proposal { project: "demo".into(), item_type: "bug".into(), from: "haiku".into(), to: "sonnet".into(), runs: 9, failed: 4, avg_rating: None, key: "bug:haiku".into() }]);
        assert_eq!(proposals(t.path(), None), p);
        assert!(proposals(t.path(), Some("other")).is_empty());
    }

    #[test]
    fn sonnet_goes_up_and_opus_has_no_up() {
        let t = tempfile::tempdir().unwrap();
        many(t.path(), "feat", "sonnet", 0, 3, 3);
        many(t.path(), "feat", "opus", 10, 3, 3);
        let p = proposals(t.path(), None);
        assert_eq!(p.iter().map(|p| (p.from.as_str(), p.to.as_str())).collect::<Vec<_>>(), [("sonnet", "opus")]);
    }

    #[test]
    fn down_for_a_clean_well_rated_opus_group() {
        let t = tempfile::tempdir().unwrap();
        many(t.path(), "feat", "opus", 0, 6, 0);
        assert!(proposals(t.path(), None).is_empty(), "no ratings, no proposal");
        for (i, s) in [5, 4, 5, 4, 4, 5].iter().enumerate().take(6) {
            rate(t.path(), "demo", &format!("I{i}"), *s);
        }
        // Average 4.5 over six rated items.
        let p = proposals(t.path(), None);
        assert_eq!(p.len(), 1, "{p:?}");
        assert_eq!((p[0].from.as_str(), p[0].to.as_str(), p[0].runs, p[0].failed, p[0].avg_rating), ("opus", "sonnet", 6, 0, Some(4.5)));
        // Sonnet and Haiku never go down.
        let t = tempfile::tempdir().unwrap();
        many(t.path(), "feat", "sonnet", 0, 6, 0);
        for i in 0..6 {
            rate(t.path(), "demo", &format!("I{i}"), 5);
        }
        assert!(proposals(t.path(), None).is_empty());
    }

    #[test]
    fn a_low_rating_on_the_done_run_is_a_failure_and_blocks_down() {
        let t = tempfile::tempdir().unwrap();
        many(t.path(), "feat", "opus", 0, 6, 0);
        for i in 0..6 {
            rate(t.path(), "demo", &format!("I{i}"), if i == 0 { 2 } else { 5 });
        }
        assert!(proposals(t.path(), None).is_empty());
        // Three of six rated 1-2: over 30% for a Sonnet group.
        let t = tempfile::tempdir().unwrap();
        many(t.path(), "feat", "sonnet", 0, 6, 0);
        for i in 0..3 {
            rate(t.path(), "demo", &format!("I{i}"), 1);
        }
        let p = proposals(t.path(), None);
        assert_eq!((p[0].to.as_str(), p[0].failed), ("opus", 3));
    }

    #[test]
    fn needs_five_runs_and_more_than_30_percent() {
        let t = tempfile::tempdir().unwrap();
        many(t.path(), "bug", "haiku", 0, 1, 3);
        assert!(proposals(t.path(), None).is_empty(), "four runs");
        let t = tempfile::tempdir().unwrap();
        many(t.path(), "bug", "haiku", 0, 7, 3);
        assert!(proposals(t.path(), None).is_empty(), "exactly 30%");
        many(t.path(), "bug", "haiku", 20, 0, 1);
        assert_eq!(proposals(t.path(), None).len(), 1, "4 of 11");
    }

    #[test]
    fn install_failed_env_blocked_limits_and_fable_do_not_count() {
        let t = tempfile::tempdir().unwrap();
        let h = t.path();
        many(h, "bug", "haiku", 0, 6, 0);
        for i in 10..14 {
            run(h, "demo", i, Some("bug"), "haiku", "needs_input", "install_failed");
        }
        run(h, "demo", 20, Some("bug"), "haiku", "needs_input", "agent_asked");
        asks::append(
            h,
            &AskLine::Ask(Ask { v: 1, project: "demo".into(), item: "I20".into(), cause: "env_blocked".into(), run_id: Some("1700000020-20".into()), ..Default::default() }),
        );
        run(h, "demo", 21, Some("bug"), "haiku", "interrupted", "usage_limit");
        run(h, "demo", 22, Some("bug"), "haiku", "error", "stopped");
        assert!(proposals(h, None).is_empty(), "{:?}", proposals(h, None));
        // An agent question that is not env_blocked does count.
        for i in 30..36 {
            run(h, "demo", i, Some("bug"), "haiku", "needs_input", "agent_asked");
        }
        assert_eq!((proposals(h, None)[0].failed, proposals(h, None)[0].runs), (6, 12), "environment runs count neither way");

        let t = tempfile::tempdir().unwrap();
        many(t.path(), "bug", "fable", 0, 2, 8);
        run(t.path(), "demo", 99, Some("bug"), "", "error", "crash");
        assert!(proposals(t.path(), None).is_empty());
    }

    #[test]
    fn type_comes_from_the_prompt_else_untyped() {
        let t = tempfile::tempdir().unwrap();
        let h = t.path();
        for i in 0..6 {
            run(h, "demo", i, None, "haiku", "needs_input", "verify_failed");
        }
        let dir = h.join("runs/demo/i0/1700000000-0");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("prompt.md"), "Backlog item I0 (`ux`):\n\nx").unwrap();
        let p = proposals(h, None);
        assert_eq!(p.len(), 1);
        assert_eq!((p[0].item_type.as_str(), p[0].runs), ("untyped", 5));
    }

    #[test]
    fn rejected_stays_hidden_for_five_more_runs() {
        let t = tempfile::tempdir().unwrap();
        let h = t.path();
        many(h, "bug", "haiku", 0, 5, 4);
        let p = proposals(h, Some("demo")).remove(0);
        let mut rules = read_rules(h, "demo");
        decide(&mut rules, &p, false, 5);
        assert_eq!(rules.rejected, vec![Rejected { key: "bug:haiku".into(), runs_at_reject: 9, at: 5 }]);
        fs::create_dir_all(h.join("model-rules")).unwrap();
        fs::write(rules_file(h, "demo"), serde_json::to_string(&rules).unwrap()).unwrap();
        assert!(proposals(h, Some("demo")).is_empty());
        many(h, "bug", "haiku", 20, 0, 4);
        assert!(proposals(h, Some("demo")).is_empty(), "13 runs");
        many(h, "bug", "haiku", 40, 0, 1);
        assert_eq!(proposals(h, Some("demo")).len(), 1, "14 runs");
    }

    #[test]
    fn accepted_is_not_shown_again() {
        let t = tempfile::tempdir().unwrap();
        let h = t.path();
        many(h, "bug", "haiku", 0, 5, 4);
        let p = proposals(h, None).remove(0);
        let mut rules = Rules::default();
        decide(&mut rules, &p, true, 7);
        assert_eq!(rules.accepted, vec![Accepted { item_type: "bug".into(), from: "haiku".into(), to: "sonnet".into(), runs: 9, failed: 4, at: 7 }]);
        fs::create_dir_all(h.join("model-rules")).unwrap();
        fs::write(rules_file(h, "demo"), serde_json::to_string(&rules).unwrap()).unwrap();
        assert!(proposals(h, None).is_empty());
    }
}
