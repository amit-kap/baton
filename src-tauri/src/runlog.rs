//! The run log: `<home>/runs.jsonl`, one JSON object per line.
//! A `run` line is written once per item run, an `event` line for each
//! project action (start, pause, hold, crash recovery). Logging never
//! breaks a run: write errors are ignored and bad lines are skipped on read.

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::io::Write;
use std::path::Path;
use std::sync::{Mutex, OnceLock};

/// Schema version of every line.
pub const V: u32 = 1;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Entry {
    Run(RunRecord),
    Event(ProjectEvent),
}

/// The usage windows, in percent, at one moment.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct UsagePct {
    pub five_hour: Option<f64>,
    pub seven_day: Option<f64>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct RunRecord {
    pub v: u32,
    /// The project folder name.
    pub project: String,
    /// End time, Unix seconds.
    pub at: i64,
    pub item: String,
    /// The item's type (`bug`, `feat`...), when known.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub item_type: Option<String>,
    pub run_id: String,
    pub started_at: i64,
    /// `done` | `needs_input` | `interrupted` | `blocked` | `error`.
    pub outcome: String,
    /// The reason code for how the run ended.
    pub reason: String,
    /// The question, error or interrupt reason (500 chars at most); empty for done.
    pub detail: String,
    /// The agent verdict's status, when there was one.
    pub verdict: Option<String>,
    pub attempt: u32,
    pub model: String,
    pub effort: String,
    /// The model the agent reported in its `system/init` event.
    pub agent_model: Option<String>,
    /// Total milliseconds per phase.
    pub phase_ms: BTreeMap<String, u64>,
    pub cost_usd: Option<f64>,
    pub turns: Option<u32>,
    pub input_tokens: Option<u64>,
    pub output_tokens: Option<u64>,
    pub cache_read_tokens: Option<u64>,
    pub cache_creation_tokens: Option<u64>,
    pub tool_calls: u32,
    pub denied: u32,
    pub files_changed: Option<u32>,
    pub insertions: Option<u32>,
    pub deletions: Option<u32>,
    pub rebase_rounds: u32,
    pub usage_start: UsagePct,
    pub usage_end: UsagePct,
    pub commit: Option<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub backfilled: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct ProjectEvent {
    pub v: u32,
    pub project: String,
    pub at: i64,
    /// `start` | `pause` | `stop_now` | `hold_start` | `hold_end` | `crash_recovery`.
    pub event: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub item: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

impl ProjectEvent {
    pub fn new(project: &str, event: &str, item: Option<&str>, detail: Option<&str>) -> ProjectEvent {
        ProjectEvent {
            v: V,
            project: project.to_string(),
            at: now(),
            event: event.to_string(),
            item: item.map(str::to_string),
            detail: detail.map(str::to_string),
        }
    }
}

/// Unix seconds.
pub fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

/// The item type in a run prompt's first line, "Backlog item D1 (`bug`):".
pub fn parse_prompt_type(prompt: &str) -> Option<String> {
    let line = prompt.lines().next()?;
    let rest = line.strip_prefix("Backlog item ")?;
    let inner = rest.split_once("(`")?.1.split_once("`)")?.0.trim();
    (!inner.is_empty()).then(|| inner.to_string())
}

/// The item type recorded in a run folder's `prompt.md`.
pub fn prompt_type(run_dir: &Path) -> Option<String> {
    parse_prompt_type(&fs::read_to_string(run_dir.join("prompt.md")).ok()?)
}

/// The first `max` characters of `s`.
pub fn truncate(s: &str, max: usize) -> String {
    s.chars().take(max).collect()
}

/// Append one JSON line to `path`. One process-wide lock, one write per line; errors are ignored.
pub fn append_line(path: &Path, value: &impl Serialize) {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    let Ok(mut line) = serde_json::to_string(value) else { return };
    line.push('\n');
    let _guard = LOCK.get_or_init(Default::default).lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    if let Some(dir) = path.parent() {
        let _ = fs::create_dir_all(dir);
    }
    if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = f.write_all(line.as_bytes());
    }
}

/// Every readable line of a JSON-lines file; blank and bad lines are skipped.
pub fn read_lines<T: DeserializeOwned>(path: &Path) -> Vec<T> {
    let text = fs::read_to_string(path).unwrap_or_default();
    text.lines().filter_map(|l| serde_json::from_str(l.trim()).ok()).collect()
}

/// Append one run-log line.
pub fn append(home: &Path, entry: &Entry) {
    append_line(&home.join("runs.jsonl"), entry);
}

/// Every readable run-log line.
pub fn read(home: &Path) -> Vec<Entry> {
    read_lines(&home.join("runs.jsonl"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> RunRecord {
        RunRecord { v: V, project: "demo".into(), item: "D1".into(), outcome: "done".into(), reason: "done".into(), attempt: 1, ..Default::default() }
    }

    #[test]
    fn prompt_type_from_the_first_line() {
        assert_eq!(parse_prompt_type("Backlog item D1 (`bug`):\n\nfix it\n").as_deref(), Some("bug"));
        assert_eq!(parse_prompt_type("Backlog item D1 (``):\n\nx"), None);
        assert_eq!(parse_prompt_type("p"), None);
        assert_eq!(parse_prompt_type(""), None);
    }

    #[test]
    fn append_then_read_round_trips() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().join("home");
        let run = Entry::Run(RunRecord { cost_usd: Some(0.5), phase_ms: BTreeMap::from([("agent".to_string(), 12)]), ..sample() });
        let event = Entry::Event(ProjectEvent::new("demo", "hold_start", None, Some("five-hour window")));
        append(&home, &run);
        append(&home, &event);
        assert_eq!(read(&home), vec![run, event]);
        let text = fs::read_to_string(home.join("runs.jsonl")).unwrap();
        assert!(text.lines().next().unwrap().starts_with(r#"{"kind":"run","v":1,"#), "{text}");
        assert!(text.lines().nth(1).unwrap().starts_with(r#"{"kind":"event","v":1,"#), "{text}");
        assert!(!text.lines().nth(1).unwrap().contains("item"), "None fields are left out");
    }

    #[test]
    fn a_garbage_line_is_skipped() {
        let dir = tempfile::tempdir().unwrap();
        append(dir.path(), &Entry::Run(sample()));
        let mut f = fs::OpenOptions::new().append(true).open(dir.path().join("runs.jsonl")).unwrap();
        writeln!(f, "not json at all\n").unwrap();
        append(dir.path(), &Entry::Event(ProjectEvent::new("demo", "start", None, None)));
        assert_eq!(read(dir.path()).len(), 2);
    }

    #[test]
    fn backfilled_is_absent_when_false() {
        let plain = serde_json::to_string(&Entry::Run(sample())).unwrap();
        assert!(!plain.contains("backfilled"), "{plain}");
        let filled = serde_json::to_string(&Entry::Run(RunRecord { backfilled: true, ..sample() })).unwrap();
        assert!(filled.contains(r#""backfilled":true"#), "{filled}");
        // A partial older line still parses.
        let partial: Entry = serde_json::from_str(r#"{"kind":"run","v":1,"project":"demo","item":"D1"}"#).unwrap();
        assert!(matches!(partial, Entry::Run(r) if r.item == "D1" && r.attempt == 0));
    }
}
