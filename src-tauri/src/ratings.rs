//! Ratings of Done items: `<home>/ratings/<project>.json`, a map from rating key
//! (the item ID, `commit:<hash>` or `line:<hash>`) to what Amit thought of it.
//! Also decides which finished run Baton should ask about next.

use crate::runlog;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

/// The reasons Amit can give for a low rating.
pub const TAGS: [&str; 5] = ["missed the point", "wrong look", "broke something", "too much changed", "should not have been done"];

/// How long after a run lands Baton still asks about it.
const ASK_WINDOW_SECS: i64 = 24 * 3600;

/// Words in an item's text that say it repairs earlier work.
const FIX_WORDS: [&str; 4] = ["fix", "broke", "regress", "bug"];

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Rating {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub score: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tag: Option<String>,
    /// Amit chose not to rate it; nothing asks again.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub skipped: bool,
    /// Earlier items this one fixes that Amit was already asked about.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub fix_offered: Vec<String>,
    /// Unix seconds of the last change.
    pub at: i64,
}

pub type Ratings = BTreeMap<String, Rating>;

#[derive(Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct RatingInput {
    pub score: Option<u8>,
    pub note: Option<String>,
    pub tag: Option<String>,
    pub skipped: bool,
    pub fix_offered: Vec<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PendingRating {
    pub item: String,
    /// Earlier, well-rated items this one says it fixes, not yet offered for a lower rating.
    pub fixes: Vec<String>,
}

/// Validate an input into a stored rating; None when it holds nothing (the entry is removed).
pub fn build(input: RatingInput, at: i64) -> Result<Option<Rating>, String> {
    if let Some(s) = input.score {
        if !(1..=5).contains(&s) {
            return Err(format!("A score is 1 to 5, not {s}"));
        }
    }
    let tag = input.tag.map(|t| t.trim().to_string()).filter(|t| !t.is_empty());
    if let Some(t) = &tag {
        if !TAGS.contains(&t.as_str()) {
            return Err(format!("Unknown tag: {t}"));
        }
    }
    let note = input.note.map(|n| n.trim().to_string()).filter(|n| !n.is_empty());
    let mut fix_offered = input.fix_offered;
    fix_offered.sort();
    fix_offered.dedup();
    let rating = Rating { score: input.score, note, tag, skipped: input.skipped, fix_offered, at };
    let empty = rating.score.is_none() && rating.note.is_none() && rating.tag.is_none() && !rating.skipped && rating.fix_offered.is_empty();
    Ok(if empty { None } else { Some(rating) })
}

/// A project's stored ratings, by project folder name.
pub fn read(home: &Path, project: &str) -> Ratings {
    let path = home.join("ratings").join(format!("{project}.json"));
    fs::read_to_string(path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

/// A rating by item ID, ignoring case.
pub fn find<'a>(ratings: &'a Ratings, id: &str) -> Option<&'a Rating> {
    ratings.iter().find(|(k, _)| k.eq_ignore_ascii_case(id)).map(|(_, v)| v)
}

/// The item text of a run's prompt: after the first line, up to `Rules for this run:`.
fn prompt_text(home: &Path, project: &str, item: &str, run_id: &str) -> String {
    let path = home.join("runs").join(project).join(item.to_lowercase()).join(run_id).join("prompt.md");
    let text = fs::read_to_string(path).unwrap_or_default();
    let body = text.split("Rules for this run:").next().unwrap_or("");
    body.split_once('\n').map(|(_, rest)| rest).unwrap_or("").to_string()
}

/// IDs named in `text` (letters then digits), uppercased, in order, without repeats.
fn named_ids(text: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for word in text.split(|c: char| !c.is_ascii_alphanumeric()) {
        let digits = word.trim_start_matches(|c: char| c.is_ascii_alphabetic());
        let letters = word.len() - digits.len();
        if letters == 0 || digits.is_empty() || !digits.chars().all(|c| c.is_ascii_digit()) {
            continue;
        }
        let id = word.to_uppercase();
        if !out.contains(&id) {
            out.push(id);
        }
    }
    out
}

/// The earlier items a run's text says it fixes: named, in the changelog, rated 3 or more, not yet offered.
fn fixes_for(home: &Path, project: &str, run: &runlog::RunRecord, changelog: &str, ratings: &Ratings, offered: &[String]) -> Vec<String> {
    let text = prompt_text(home, project, &run.item, &run.run_id);
    let lower = text.to_lowercase();
    if !FIX_WORDS.iter().any(|w| lower.contains(w)) {
        return Vec::new();
    }
    let log = changelog.to_uppercase();
    named_ids(&text)
        .into_iter()
        .filter(|id| !id.eq_ignore_ascii_case(&run.item))
        .filter(|id| log.contains(&format!("**{id}**")))
        .filter(|id| find(ratings, id).and_then(|r| r.score).is_some_and(|s| s >= 3))
        .filter(|id| !offered.iter().any(|o| o.eq_ignore_ascii_case(id)))
        .collect()
}

/// The newest live `done` run from the last 24 hours that has no rating yet, or
/// whose rating still has fixes to offer. `project` is the project's path.
pub fn pending(home: &Path, project: &Path, ratings: &Ratings, now: i64) -> Option<PendingRating> {
    let name = project.file_name()?.to_string_lossy().to_string();
    let changelog = fs::read_to_string(project.join("changelog.md")).unwrap_or_default();
    let mut runs: Vec<runlog::RunRecord> = runlog::read(home)
        .into_iter()
        .filter_map(|e| match e {
            runlog::Entry::Run(r) => Some(r),
            _ => None,
        })
        .filter(|r| r.project == name && r.outcome == "done" && !r.backfilled && r.at >= now - ASK_WINDOW_SECS)
        .collect();
    runs.sort_by_key(|r| std::cmp::Reverse(r.at));
    for run in runs {
        let entry = find(ratings, &run.item);
        let offered = entry.map(|r| r.fix_offered.as_slice()).unwrap_or(&[]);
        let fixes = fixes_for(home, &name, &run, &changelog, ratings, offered);
        if entry.is_none() || !fixes.is_empty() {
            return Some(PendingRating { item: run.item, fixes });
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(score: u8) -> RatingInput {
        RatingInput { score: Some(score), ..Default::default() }
    }

    fn run_line(home: &Path, item: &str, run_id: &str, at: i64, outcome: &str, backfilled: bool, prompt: Option<&str>) {
        let rec = runlog::RunRecord { v: 1, project: "demo".into(), at, item: item.into(), run_id: run_id.into(), outcome: outcome.into(), backfilled, ..Default::default() };
        runlog::append(home, &runlog::Entry::Run(rec));
        if let Some(p) = prompt {
            let dir = home.join("runs/demo").join(item.to_lowercase()).join(run_id);
            fs::create_dir_all(&dir).unwrap();
            fs::write(dir.join("prompt.md"), format!("Backlog item {item} (`bug`):\n\n{p}\n\nRules for this run:\n1. Work only here.\n")).unwrap();
        }
    }

    fn rated(score: u8) -> Rating {
        build(input(score), 1).unwrap().unwrap()
    }

    #[test]
    fn build_validates_and_trims() {
        assert!(build(input(0), 1).unwrap_err().contains("1 to 5"));
        assert!(build(input(6), 1).is_err());
        let bad = RatingInput { score: Some(3), tag: Some("meh".into()), ..Default::default() };
        assert!(build(bad, 1).unwrap_err().contains("Unknown tag"));
        let full = RatingInput { score: Some(2), note: Some("  too wide \n".into()), tag: Some("wrong look".into()), ..Default::default() };
        let r = build(full, 9).unwrap().unwrap();
        assert_eq!((r.score, r.note.as_deref(), r.tag.as_deref(), r.at), (Some(2), Some("too wide"), Some("wrong look"), 9));
        // Nothing to keep: the entry goes away.
        assert_eq!(build(RatingInput { note: Some("  ".into()), ..Default::default() }, 1).unwrap(), None);
        assert!(build(RatingInput { skipped: true, ..Default::default() }, 1).unwrap().unwrap().skipped);
    }

    #[test]
    fn serialises_camel_case_without_empty_fields() {
        let r = build(RatingInput { score: Some(4), fix_offered: vec!["B2".into(), "B2".into()], ..Default::default() }, 5).unwrap().unwrap();
        assert_eq!(serde_json::to_string(&r).unwrap(), r#"{"score":4,"fixOffered":["B2"],"at":5}"#);
    }

    #[test]
    fn named_ids_finds_ids_only() {
        assert_eq!(named_ids("Fix D7, and d7 again (L12) in v2 of C3-4"), vec!["D7", "L12", "V2", "C3"]);
        assert!(named_ids("no ids here 42 abc").is_empty());
    }

    #[test]
    fn pending_picks_the_newest_unrated_live_run_in_24h() {
        let tmp = tempfile::tempdir().unwrap();
        let (home, project) = (tmp.path().join("home"), tmp.path().join("projects/demo"));
        fs::create_dir_all(&project).unwrap();
        let now = 1_000_000;
        run_line(&home, "A1", "r1", now - 100, "done", false, None);
        run_line(&home, "A2", "r2", now - 50, "done", true, None); // backfilled
        run_line(&home, "A3", "r3", now - 40, "needs_input", false, None);
        run_line(&home, "A4", "r4", now - 25 * 3600, "done", false, None); // too old
        run_line(&home, "A5", "r5", now - 10, "done", false, None);
        let mut ratings = Ratings::new();
        let got = pending(&home, &project, &ratings, now).unwrap();
        assert_eq!(got, PendingRating { item: "A5".into(), fixes: vec![] });
        // Rated or skipped: the next one back.
        ratings.insert("a5".into(), build(RatingInput { skipped: true, ..Default::default() }, 1).unwrap().unwrap());
        assert_eq!(pending(&home, &project, &ratings, now).unwrap().item, "A1");
        ratings.insert("A1".into(), rated(4));
        assert_eq!(pending(&home, &project, &ratings, now), None);
    }

    #[test]
    fn pending_finds_a_fix_and_stops_once_offered() {
        let tmp = tempfile::tempdir().unwrap();
        let (home, project) = (tmp.path().join("home"), tmp.path().join("projects/demo"));
        fs::create_dir_all(&project).unwrap();
        fs::write(project.join("changelog.md"), "# Changelog\n\n- **B2** `feat` Made it. abc1234\n- **B1** `feat` Older. def5678\n").unwrap();
        let now = 1_000_000;
        run_line(&home, "B9", "r9", now - 10, "done", false, Some("Fix the layout that B2 broke and unrelated B1x or Z9."));
        let mut ratings = Ratings::new();
        // The earlier item is not rated well: nothing to lower.
        ratings.insert("B2".into(), rated(2));
        assert_eq!(pending(&home, &project, &ratings, now).unwrap().fixes, Vec::<String>::new());
        ratings.insert("B2".into(), rated(4));
        let got = pending(&home, &project, &ratings, now).unwrap();
        assert_eq!(got, PendingRating { item: "B9".into(), fixes: vec!["B2".into()] });
        // Rated, but the fix is still to be offered.
        ratings.insert("B9".into(), rated(5));
        assert_eq!(pending(&home, &project, &ratings, now).unwrap().fixes, vec!["B2".to_string()]);
        // Once offered, it is not offered again.
        ratings.insert("B9".into(), build(RatingInput { score: Some(5), fix_offered: vec!["B2".into()], ..Default::default() }, 2).unwrap().unwrap());
        assert_eq!(pending(&home, &project, &ratings, now), None);
    }

    #[test]
    fn no_fix_words_or_no_prompt_means_no_fixes() {
        let tmp = tempfile::tempdir().unwrap();
        let (home, project) = (tmp.path().join("home"), tmp.path().join("projects/demo"));
        fs::create_dir_all(&project).unwrap();
        fs::write(project.join("changelog.md"), "- **B2** `feat` Made it.\n").unwrap();
        let now = 1_000_000;
        let ratings: Ratings = [("B2".to_string(), rated(5))].into();
        run_line(&home, "B8", "r8", now - 20, "done", false, Some("Extend B2 with a new column."));
        assert!(pending(&home, &project, &ratings, now).unwrap().fixes.is_empty());
        let (home2, _) = (tmp.path().join("home2"), ());
        run_line(&home2, "B8", "r8", now - 20, "done", false, None);
        assert!(pending(&home2, &project, &ratings, now).unwrap().fixes.is_empty());
    }
}
