//! The numbers behind the Stats view. Joins the run log, the Needs input log and the
//! ratings by project and item, and returns ready-made figures so the UI does no maths.

use crate::asks::{self, AskLine};
use crate::ratings::{self, Ratings};
use crate::runlog::{self, Entry, RunRecord};
use serde::Serialize;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::Path;

const WEEK: i64 = 7 * 86400;
const MAX_QUESTIONS: usize = 200;

#[derive(Serialize, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Week {
    /// Monday 00:00 UTC, Unix seconds.
    pub week_start: i64,
    pub asks: u32,
    pub items: u32,
    pub value: Option<f64>,
}

#[derive(Serialize, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Cause {
    pub cause: String,
    pub count: u32,
    pub wait_secs_median: Option<i64>,
}

#[derive(Serialize, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Question {
    pub project: String,
    pub item: String,
    pub at: i64,
    pub cause: String,
    pub question: String,
    pub how: Option<String>,
    pub answer: Option<String>,
    pub wait_secs: Option<i64>,
    pub run_dir: Option<String>,
}

#[derive(Serialize, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ModelRow {
    pub model: String,
    pub effort: String,
    pub runs: u32,
    pub first_try: Option<f64>,
    pub needs_per10: Option<f64>,
    pub avg_rating: Option<f64>,
    pub failed_rating_share: Option<f64>,
    pub cost_usd: Option<f64>,
}

#[derive(Serialize, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Phase {
    pub phase: String,
    pub ms: u64,
}

#[derive(Serialize, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Stats {
    pub items_done: u32,
    pub items_run: u32,
    pub first_try: Option<f64>,
    pub needs_per10: Option<f64>,
    pub needs_per10_by_week: Vec<Week>,
    pub median_item_secs: Option<i64>,
    pub cost_per_item: Option<f64>,
    pub needs_by_cause: Vec<Cause>,
    pub waiting_now: u32,
    pub wait_secs_total: i64,
    pub questions: Vec<Question>,
    pub by_model: Vec<ModelRow>,
    pub phases: Vec<Phase>,
}

/// Monday 00:00 UTC of the week holding `t`.
pub fn week_start(t: i64) -> i64 {
    let days = t.div_euclid(86400);
    // 1970-01-01 was a Thursday: three days after Monday.
    (days - (days + 3).rem_euclid(7)) * 86400
}

fn median(mut v: Vec<i64>) -> Option<i64> {
    if v.is_empty() {
        return None;
    }
    v.sort_unstable();
    let n = v.len();
    Some(if n % 2 == 1 { v[n / 2] } else { (v[n / 2 - 1] + v[n / 2]) / 2 })
}

fn ratio(a: usize, b: usize) -> Option<f64> {
    (b > 0).then(|| a as f64 / b as f64)
}

type Key = (String, String);

fn key(project: &str, item: &str) -> Key {
    (project.to_string(), item.to_lowercase())
}

fn read_ratings(home: &Path, project: &str) -> Ratings {
    let path = home.join("ratings").join(format!("{project}.json"));
    fs::read_to_string(path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

/// An outcome that is not a real attempt at the item.
fn not_an_attempt(r: &RunRecord) -> bool {
    r.outcome == "usage_limit" || r.outcome == "stopped"
}

struct Group<'a> {
    runs: Vec<&'a RunRecord>,
}

pub fn stats(home: &Path, project: Option<&str>, since: Option<i64>, _now: i64) -> Stats {
    let in_range = |at: i64| since.is_none_or(|s| at >= s);
    let mine = |p: &str| project.is_none_or(|want| want == p);

    let runs: Vec<RunRecord> = runlog::read(home)
        .into_iter()
        .filter_map(|e| match e {
            Entry::Run(r) => Some(r),
            _ => None,
        })
        .filter(|r| mine(&r.project) && in_range(r.at))
        .collect();
    let lines: Vec<AskLine> = asks::read(home).into_iter().filter(|l| match l {
        AskLine::Ask(a) => mine(&a.project),
        AskLine::Resolved(r) => mine(&r.project),
    }).collect();

    // Runs per item, oldest first.
    let mut by_item: BTreeMap<Key, Group> = BTreeMap::new();
    for r in &runs {
        by_item.entry(key(&r.project, &r.item)).or_insert_with(|| Group { runs: Vec::new() }).runs.push(r);
    }
    for g in by_item.values_mut() {
        g.runs.sort_by_key(|r| (r.started_at, r.at));
    }
    let items_run = by_item.len();
    let done_items: Vec<(&Key, &Group)> = by_item.iter().filter(|(_, g)| g.runs.iter().any(|r| r.outcome == "done")).collect();
    let items_done = done_items.len();

    let first_try_of = |g: &Group| g.runs.iter().find(|r| !not_an_attempt(r)).is_some_and(|r| r.outcome == "done");
    let first_try = ratio(done_items.iter().filter(|(_, g)| first_try_of(g)).count(), items_done);

    let median_item_secs = median(
        done_items
            .iter()
            .filter_map(|(_, g)| {
                let done_at = g.runs.iter().filter(|r| r.outcome == "done").map(|r| r.at).min()?;
                Some(done_at - g.runs.first()?.started_at)
            })
            .collect(),
    );

    let costs: Vec<f64> = runs.iter().filter_map(|r| r.cost_usd).collect();
    let cost_per_item = (items_done > 0 && !costs.is_empty()).then(|| costs.iter().sum::<f64>() / items_done as f64);

    // Asks, each paired with the next resolution of the same item.
    struct Paired {
        ask: asks::Ask,
        resolved: Option<asks::Resolved>,
    }
    let mut paired: Vec<Paired> = Vec::new();
    let mut pending: HashMap<Key, usize> = HashMap::new();
    for line in &lines {
        match line {
            AskLine::Ask(a) => {
                pending.insert(key(&a.project, &a.item), paired.len());
                paired.push(Paired { ask: a.clone(), resolved: None });
            }
            AskLine::Resolved(r) => {
                if let Some(i) = pending.remove(&key(&r.project, &r.item)) {
                    paired[i].resolved = Some(r.clone());
                }
            }
        }
    }
    let counted: Vec<&Paired> = paired.iter().filter(|p| in_range(p.ask.at)).collect();
    let ask_count = counted.len();
    let needs_per10 = (items_run > 0).then(|| ask_count as f64 / items_run as f64 * 10.0);

    // By week, from the first to the last week that has any line.
    let mut stamps: Vec<i64> = runs.iter().map(|r| r.at).collect();
    stamps.extend(counted.iter().map(|p| p.ask.at));
    let mut needs_per10_by_week = Vec::new();
    if let (Some(&lo), Some(&hi)) = (stamps.iter().min(), stamps.iter().max()) {
        let mut w = week_start(lo);
        while w <= week_start(hi) {
            let items: HashSet<Key> = runs.iter().filter(|r| week_start(r.at) == w).map(|r| key(&r.project, &r.item)).collect();
            let asks_n = counted.iter().filter(|p| week_start(p.ask.at) == w).count();
            needs_per10_by_week.push(Week {
                week_start: w,
                asks: asks_n as u32,
                items: items.len() as u32,
                value: (!items.is_empty()).then(|| asks_n as f64 / items.len() as f64 * 10.0),
            });
            w += WEEK;
        }
    }

    let mut causes: BTreeMap<&str, (u32, Vec<i64>)> = BTreeMap::new();
    for p in &counted {
        let e = causes.entry(p.ask.cause.as_str()).or_default();
        e.0 += 1;
        if let Some(w) = p.resolved.as_ref().and_then(|r| r.wait_secs) {
            e.1.push(w);
        }
    }
    let mut needs_by_cause: Vec<Cause> = causes
        .into_iter()
        .map(|(cause, (count, waits))| Cause { cause: cause.to_string(), count, wait_secs_median: median(waits) })
        .collect();
    needs_by_cause.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.cause.cmp(&b.cause)));

    let waiting_now = match project {
        Some(p) => asks::open_asks(&lines, p).len(),
        None => {
            let names: HashSet<&str> = lines
                .iter()
                .map(|l| match l {
                    AskLine::Ask(a) => a.project.as_str(),
                    AskLine::Resolved(r) => r.project.as_str(),
                })
                .collect();
            names.into_iter().map(|p| asks::open_asks(&lines, p).len()).sum()
        }
    } as u32;
    let wait_secs_total: i64 = lines
        .iter()
        .filter_map(|l| match l {
            AskLine::Resolved(r) if in_range(r.at) => r.wait_secs,
            _ => None,
        })
        .sum();

    let mut questions: Vec<Question> = counted
        .iter()
        .map(|p| {
            let a = &p.ask;
            let run_dir = a
                .run_id
                .as_ref()
                .map(|id| home.join("runs").join(&a.project).join(a.item.to_lowercase()).join(id))
                .filter(|d| d.is_dir())
                .map(|d| d.to_string_lossy().to_string());
            Question {
                project: a.project.clone(),
                item: a.item.clone(),
                at: a.at,
                cause: a.cause.clone(),
                question: a.question.clone(),
                how: p.resolved.as_ref().map(|r| r.how.clone()),
                answer: p.resolved.as_ref().map(|r| r.answer.clone()).filter(|s| !s.is_empty()),
                wait_secs: p.resolved.as_ref().and_then(|r| r.wait_secs),
                run_dir,
            }
        })
        .collect();
    questions.sort_by(|a, b| b.at.cmp(&a.at));
    questions.truncate(MAX_QUESTIONS);

    // By model and effort: runs by their own line, items (asks, ratings) by their latest run.
    let model_of = |r: &RunRecord| (if r.model.is_empty() { "unknown".to_string() } else { r.model.clone() }, r.effort.clone());
    let mut ratings_by_project: HashMap<String, Ratings> = HashMap::new();
    let mut rows: BTreeMap<(String, String), ModelRow> = BTreeMap::new();
    let mut tally: BTreeMap<(String, String), (usize, usize, Vec<u8>)> = BTreeMap::new(); // items, done-first-try, scores
    let mut done_in: BTreeMap<(String, String), usize> = BTreeMap::new();
    for r in &runs {
        let row = rows.entry(model_of(r)).or_default();
        row.runs += 1;
        if let Some(c) = r.cost_usd {
            *row.cost_usd.get_or_insert(0.0) += c;
        }
    }
    let mut item_group: HashMap<&Key, (String, String)> = HashMap::new();
    for (k, g) in &by_item {
        let latest = g.runs.iter().max_by_key(|r| (r.started_at, r.at)).expect("an item has a run");
        let m = model_of(latest);
        item_group.insert(k, m.clone());
        let t = tally.entry(m.clone()).or_default();
        t.0 += 1;
        let ratings = ratings_by_project.entry(k.0.clone()).or_insert_with(|| read_ratings(home, &k.0));
        if let Some(s) = ratings::find(ratings, &k.1).and_then(|r| r.score) {
            t.2.push(s);
        }
        if let Some(done) = g.runs.iter().find(|r| r.outcome == "done") {
            let dm = model_of(done);
            *done_in.entry(dm.clone()).or_default() += 1;
            if first_try_of(g) {
                tally.entry(dm).or_default().1 += 1;
            }
        }
    }
    let mut asks_in: BTreeMap<(String, String), usize> = BTreeMap::new();
    for p in &counted {
        if let Some(m) = item_group.get(&key(&p.ask.project, &p.ask.item)) {
            *asks_in.entry(m.clone()).or_default() += 1;
        }
    }
    let mut by_model: Vec<ModelRow> = rows
        .into_iter()
        .map(|((model, effort), mut row)| {
            let k = (model.clone(), effort.clone());
            let (items, first, scores) = tally.get(&k).cloned().unwrap_or_default();
            row.first_try = ratio(first, done_in.get(&k).copied().unwrap_or(0));
            row.needs_per10 = ratio(asks_in.get(&k).copied().unwrap_or(0), items).map(|x| x * 10.0);
            row.avg_rating = (!scores.is_empty()).then(|| scores.iter().map(|&s| f64::from(s)).sum::<f64>() / scores.len() as f64);
            row.failed_rating_share = ratio(scores.iter().filter(|&&s| s <= 2).count(), scores.len());
            row.model = model;
            row.effort = effort;
            row
        })
        .collect();
    by_model.sort_by(|a, b| b.runs.cmp(&a.runs).then_with(|| a.model.cmp(&b.model)).then_with(|| a.effort.cmp(&b.effort)));

    let mut phase_ms: BTreeMap<&str, u64> = BTreeMap::new();
    for r in &runs {
        for (p, ms) in &r.phase_ms {
            *phase_ms.entry(p.as_str()).or_default() += ms;
        }
    }
    let mut phases: Vec<Phase> = phase_ms.into_iter().map(|(phase, ms)| Phase { phase: phase.to_string(), ms }).collect();
    phases.sort_by(|a, b| b.ms.cmp(&a.ms).then_with(|| a.phase.cmp(&b.phase)));

    Stats {
        items_done: items_done as u32,
        items_run: items_run as u32,
        first_try,
        needs_per10,
        needs_per10_by_week,
        median_item_secs,
        cost_per_item,
        needs_by_cause,
        waiting_now,
        wait_secs_total,
        questions,
        by_model,
        phases,
    }
}

/// The start of a range (`7d`, `30d`, `90d`, `all`); None means all time.
pub fn since_for(range: &str, now: i64) -> Result<Option<i64>, String> {
    Ok(match range {
        "7d" => Some(now - 7 * 86400),
        "30d" => Some(now - 30 * 86400),
        "90d" => Some(now - 90 * 86400),
        "all" => None,
        other => return Err(format!("Unknown range: {other}")),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::asks::{Ask, Resolved};

    // 2026-12-07 is a Monday.
    const W0: i64 = 1_796_601_600;
    const NOW: i64 = W0 + 3 * WEEK + 3600;

    fn run(project: &str, item: &str, started: i64, secs: i64, outcome: &str, model: &str, effort: &str, cost: Option<f64>) -> Entry {
        Entry::Run(RunRecord {
            v: 1,
            project: project.into(),
            item: item.into(),
            run_id: format!("{item}-{started}"),
            started_at: started,
            at: started + secs,
            outcome: outcome.into(),
            model: model.into(),
            effort: effort.into(),
            cost_usd: cost,
            phase_ms: BTreeMap::from([("agent".to_string(), 1000), ("verify".to_string(), 500)]),
            ..Default::default()
        })
    }

    fn ask(project: &str, item: &str, at: i64, cause: &str, run_id: Option<&str>) -> AskLine {
        AskLine::Ask(Ask { v: 1, project: project.into(), at, item: item.into(), cause: cause.into(), question: format!("{item}?"), run_id: run_id.map(str::to_string), ..Default::default() })
    }

    fn resolved(project: &str, item: &str, at: i64, ask_at: i64, how: &str, answer: &str) -> AskLine {
        AskLine::Resolved(Resolved { v: 1, project: project.into(), at, item: item.into(), how: how.into(), answer: answer.into(), ask_at: Some(ask_at), wait_secs: Some(at - ask_at), backfilled: false })
    }

    /// demo: D1 done first try (sonnet), D2 limit then done (sonnet), D3 failed then done (haiku, asked),
    /// D4 asked twice, still waiting (opus). other: X1 done (opus).
    fn fixture() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let h = dir.path();
        let day = 86400;
        for e in [
            run("demo", "D1", W0 + 100, 600, "done", "sonnet", "medium", Some(0.5)),
            run("demo", "D2", W0 + day, 60, "usage_limit", "sonnet", "medium", None),
            run("demo", "D2", W0 + day + 100, 1200, "done", "sonnet", "medium", Some(1.0)),
            run("demo", "D3", W0 + 2 * day, 100, "needs_input", "haiku", "low", Some(0.25)),
            run("demo", "D3", W0 + 2 * day + 7200, 300, "done", "haiku", "low", Some(0.25)),
            // Two weeks later.
            run("demo", "D4", W0 + 2 * WEEK + 100, 100, "needs_input", "opus", "high", Some(2.0)),
            run("other", "X1", W0 + WEEK + 100, 1000, "done", "opus", "high", Some(3.0)),
        ] {
            runlog::append(h, &e);
        }
        for l in [
            ask("demo", "D3", W0 + 2 * day + 100, "verify_failed", Some("D3-172800")),
            resolved("demo", "d3", W0 + 2 * day + 4100, W0 + 2 * day + 100, "answered_in_app", "Retry"),
            ask("demo", "D4", W0 + 2 * WEEK + 200, "agent_question", None),
            ask("demo", "D4", W0 + 2 * WEEK + 300, "agent_question", None),
            ask("other", "X1", W0 + WEEK + 50, "guard", None),
            resolved("other", "X1", W0 + WEEK + 150, W0 + WEEK + 50, "edited_by_hand", ""),
        ] {
            asks::append(h, &l);
        }
        fs::create_dir_all(h.join("ratings")).unwrap();
        fs::write(h.join("ratings/demo.json"), r#"{"D1":{"score":5,"at":1},"d2":{"score":2,"at":1},"D3":{"score":4,"at":1}}"#).unwrap();
        fs::create_dir_all(h.join("runs/demo/d3/D3-172800")).unwrap();
        dir
    }

    #[test]
    fn weeks_start_on_monday() {
        assert_eq!(week_start(W0), W0);
        assert_eq!(week_start(W0 + WEEK - 1), W0);
        assert_eq!(week_start(W0 + WEEK), W0 + WEEK);
        assert_eq!(week_start(0), -3 * 86400);
    }

    #[test]
    fn empty_home_is_all_empty() {
        let dir = tempfile::tempdir().unwrap();
        let s = stats(dir.path(), None, None, NOW);
        assert_eq!(s, Stats::default());
    }

    #[test]
    fn headline_numbers_for_one_project() {
        let dir = fixture();
        let s = stats(dir.path(), Some("demo"), None, NOW);
        assert_eq!((s.items_done, s.items_run), (3, 4));
        // D1 and D2 are first tries (D2's usage_limit is not an attempt); D3 is not.
        assert!((s.first_try.unwrap() - 2.0 / 3.0).abs() < 1e-9);
        // 3 asks over 4 items.
        assert!((s.needs_per10.unwrap() - 7.5).abs() < 1e-9);
        // Times: D1 600, D2 1300 - 0 (limit run is the first run line: started W0+day), D3 7500.
        // D1: 600; D2: done at +1300 from first start; D3: 7200+300 = 7500. Median of three.
        assert_eq!(s.median_item_secs, Some(1300));
        // Cost 0.5 + 1 + 0.25 + 0.25 + 2 over 3 done items.
        assert!((s.cost_per_item.unwrap() - 4.0 / 3.0).abs() < 1e-9);
        assert_eq!(s.waiting_now, 1);
        assert_eq!(s.wait_secs_total, 4000);
    }

    #[test]
    fn all_projects_join_everything() {
        let dir = fixture();
        let s = stats(dir.path(), None, None, NOW);
        assert_eq!((s.items_done, s.items_run), (4, 5));
        assert!((s.needs_per10.unwrap() - 8.0).abs() < 1e-9);
        assert_eq!(s.waiting_now, 1);
        // Median of an even count: done times 600, 1000, 1300, 7500 -> (1000 + 1300) / 2.
        assert_eq!(s.median_item_secs, Some(1150));
        assert_eq!(s.wait_secs_total, 4100);
    }

    #[test]
    fn weeks_include_empty_ones() {
        let dir = fixture();
        let s = stats(dir.path(), Some("demo"), None, NOW);
        let weeks: Vec<(i64, u32, u32)> = s.needs_per10_by_week.iter().map(|w| (w.week_start, w.asks, w.items)).collect();
        assert_eq!(weeks, vec![(W0, 1, 3), (W0 + WEEK, 0, 0), (W0 + 2 * WEEK, 2, 1)]);
        let values: Vec<Option<f64>> = s.needs_per10_by_week.iter().map(|w| w.value).collect();
        assert!((values[0].unwrap() - 10.0 / 3.0).abs() < 1e-9);
        assert_eq!((values[1], values[2]), (None, Some(20.0)));
    }

    #[test]
    fn range_cuts_off_older_lines() {
        let dir = fixture();
        let s = stats(dir.path(), Some("demo"), Some(W0 + 2 * WEEK), NOW);
        assert_eq!((s.items_done, s.items_run), (0, 1));
        assert_eq!(s.first_try, None);
        assert_eq!(s.median_item_secs, None);
        assert_eq!(s.cost_per_item, None);
        assert!((s.needs_per10.unwrap() - 20.0).abs() < 1e-9);
        assert_eq!(s.needs_per10_by_week.len(), 1);
        assert_eq!(s.questions.len(), 2);
        assert_eq!(s.wait_secs_total, 0);
    }

    #[test]
    fn causes_questions_and_phases() {
        let dir = fixture();
        let s = stats(dir.path(), Some("demo"), None, NOW);
        let causes: Vec<(&str, u32, Option<i64>)> = s.needs_by_cause.iter().map(|c| (c.cause.as_str(), c.count, c.wait_secs_median)).collect();
        assert_eq!(causes, vec![("agent_question", 2, None), ("verify_failed", 1, Some(4000))]);
        // Newest first; D4's second ask is the newest.
        assert_eq!(s.questions[0].item, "D4");
        assert_eq!(s.questions[0].how, None);
        let d3 = s.questions.iter().find(|q| q.item == "D3").unwrap();
        assert_eq!((d3.how.as_deref(), d3.answer.as_deref(), d3.wait_secs), (Some("answered_in_app"), Some("Retry"), Some(4000)));
        assert!(d3.run_dir.as_ref().unwrap().ends_with("runs/demo/d3/D3-172800"));
        assert!(s.questions.iter().filter(|q| q.item == "D4").all(|q| q.run_dir.is_none()));
        // 6 demo runs, 1000 ms agent + 500 verify each.
        assert_eq!(s.phases, vec![Phase { phase: "agent".into(), ms: 6000 }, Phase { phase: "verify".into(), ms: 3000 }]);
    }

    #[test]
    fn by_model_attributes_by_latest_run() {
        let dir = fixture();
        let s = stats(dir.path(), Some("demo"), None, NOW);
        let rows: Vec<(&str, &str, u32)> = s.by_model.iter().map(|m| (m.model.as_str(), m.effort.as_str(), m.runs)).collect();
        assert_eq!(rows, vec![("sonnet", "medium", 3), ("haiku", "low", 2), ("opus", "high", 1)]);
        let sonnet = &s.by_model[0];
        assert_eq!(sonnet.first_try, Some(1.0));
        assert_eq!(sonnet.needs_per10, Some(0.0));
        assert_eq!(sonnet.avg_rating, Some(3.5));
        assert_eq!(sonnet.failed_rating_share, Some(0.5));
        assert_eq!(sonnet.cost_usd, Some(1.5));
        let haiku = &s.by_model[1];
        assert_eq!(haiku.first_try, Some(0.0));
        assert_eq!(haiku.needs_per10, Some(10.0));
        assert_eq!(haiku.avg_rating, Some(4.0));
        assert_eq!(haiku.failed_rating_share, Some(0.0));
        let opus = &s.by_model[2];
        assert_eq!((opus.first_try, opus.needs_per10, opus.avg_rating, opus.failed_rating_share), (None, Some(20.0), None, None));
    }

    #[test]
    fn empty_model_is_unknown_and_ranges_parse() {
        let dir = tempfile::tempdir().unwrap();
        runlog::append(dir.path(), &run("demo", "D1", 100, 10, "done", "", "", None));
        let s = stats(dir.path(), None, None, NOW);
        assert_eq!(s.by_model[0].model, "unknown");
        assert_eq!(s.cost_per_item, None);
        assert_eq!(since_for("7d", 1_000_000).unwrap(), Some(1_000_000 - 7 * 86400));
        assert_eq!(since_for("all", 5).unwrap(), None);
        assert!(since_for("1y", 5).is_err());
    }
}
