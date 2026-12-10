//! Projects that run: Start / Pause, the loop per project (up to `max_items`
//! items at once), the state file and launch recovery, usage and the hold
//! policy, and the cap on projects running at once (docs/runner-design.md,
//! sections 4–7).

use crate::asks;
use crate::bookkeeping;
use crate::proposals::{self, Accepted, Proposal};
use crate::ratings::{self, PendingRating, RatingInput, Ratings};
use crate::runlog;
use crate::runner::{self, ItemRun, Outcome, Settings};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::panic::AssertUnwindSafe;
use std::sync::{mpsc, Arc, Condvar, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

// ---------- config and usage ----------

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Config {
    pub schema_version: u32,
    pub max_parallel: usize,
    pub five_hour_hold: f64,
    pub weekly_hold: f64,
    /// Override the agent command (tests, other agents). Empty = Claude Code.
    pub agent_cmd: String,
}

impl Default for Config {
    fn default() -> Self {
        Config { schema_version: 1, max_parallel: 2, five_hour_hold: 85.0, weekly_hold: 90.0, agent_cmd: String::new() }
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Window {
    pub pct: Option<f64>,
    pub resets_at: Option<i64>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub five_hour: Window,
    pub seven_day: Window,
    /// Unix seconds of the newest number.
    pub as_of: Option<i64>,
    pub source: Option<String>,
    /// A warning or rejection seen in a run, until this time.
    pub warning_until: Option<i64>,
}

/// Fold one `rate_limit_event` into the usage picture. Checked on CLI
/// 2.1.318: `rate_limit_info.unifiedWindows` holds both windows, each with
/// `utilization` (0–1), `resetsAt` (Unix seconds) and `status`.
pub fn apply_rate_event(u: &mut Usage, v: &serde_json::Value, at: i64) {
    let info = if v["rate_limit_info"].is_object() { &v["rate_limit_info"] } else { v };
    let pct = |w: &serde_json::Value| w["utilization"].as_f64().map(|x| ((if x <= 1.0 { x * 100.0 } else { x }) * 10.0).round() / 10.0);
    let fold = |w: &mut Window, src: &serde_json::Value| {
        if let Some(p) = pct(src) {
            w.pct = Some(p);
        }
        if let Some(r) = src["resetsAt"].as_i64() {
            w.resets_at = Some(r);
        }
    };
    let unified = &info["unifiedWindows"];
    let mut seen = false;
    if unified.is_object() {
        for (key, w) in [("five_hour", &mut u.five_hour), ("seven_day", &mut u.seven_day)] {
            if unified[key].is_object() {
                fold(w, &unified[key]);
                seen = true;
            }
        }
    } else {
        let kind = info["rateLimitType"].as_str().unwrap_or("");
        let w = if kind.contains("seven") || kind.contains("week") {
            Some(&mut u.seven_day)
        } else if kind.contains("five") || kind.contains("session") {
            Some(&mut u.five_hour)
        } else {
            None
        };
        if let Some(w) = w {
            fold(w, info);
            seen = true;
        }
    }
    if seen {
        u.as_of = Some(at);
        u.source = Some("Baton run".into());
    }
    // Only a rejection holds by itself. The plan warns from 75% of the week,
    // which would stop work for days; the thresholds handle "near".
    if info["status"].as_str() == Some("rejected") {
        let resets = info["resetsAt"].as_i64().unwrap_or(at + 3600);
        u.warning_until = Some(resets);
    }
}

/// The text `claude -p /usage` prints: "Current session: 30% used · resets …"
/// and "Current week (all models): 76% used · resets …".
pub fn parse_usage_text(text: &str) -> (Option<f64>, Option<f64>) {
    let pct = |prefix: &str| {
        text.lines().find(|l| l.trim_start().starts_with(prefix)).and_then(|l| {
            let after = l.split(':').nth(1)?;
            after.trim().split('%').next()?.trim().parse::<f64>().ok()
        })
    };
    (pct("Current session"), pct("Current week (all models)"))
}

/// The status line's `rate_limits` object (written by the opt-in tap).
pub fn read_statusline_usage(path: &Path) -> Option<Usage> {
    let text = fs::read_to_string(path).ok()?;
    let v: serde_json::Value = serde_json::from_str(&text).ok()?;
    let rl = if v["rate_limits"].is_object() { &v["rate_limits"] } else { &v };
    let win = |w: &serde_json::Value| Window { pct: w["used_percentage"].as_f64(), resets_at: w["resets_at"].as_i64() };
    let modified = fs::metadata(path).ok()?.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_secs() as i64;
    Some(Usage {
        five_hour: win(&rl["five_hour"]),
        seven_day: win(&rl["seven_day"]),
        as_of: Some(modified),
        source: Some("status line".into()),
        warning_until: None,
    })
}

/// Why not to start a new item now, and until when.
pub fn hold_reason(u: &Usage, c: &Config, at: i64) -> Option<(String, Option<i64>)> {
    if let Some(until) = u.warning_until.filter(|t| *t > at) {
        return Some(("near the usage limit".into(), Some(until)));
    }
    let check = |w: &Window, limit: f64, name: &str| {
        let fresh = w.resets_at.map(|r| r > at).unwrap_or(true);
        match w.pct {
            Some(p) if fresh && p >= limit => Some((format!("{name} usage at {p:.0}%"), w.resets_at)),
            _ => None,
        }
    };
    check(&u.five_hour, c.five_hour_hold, "5-hour").or_else(|| check(&u.seven_day, c.weekly_hold, "weekly"))
}

// ---------- per-project state ----------

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub enum Mode {
    #[default]
    Stopped,
    Running,
    Pausing,
    WaitingLimit,
    WaitingSlot,
    Blocked,
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Current {
    pub item_id: String,
    pub phase: String,
    pub detail: String,
    pub attempt: u32,
    pub started_at: i64,
}

pub const MAX_ITEMS: usize = 3;

fn one_item() -> usize {
    1
}

pub fn clamp_items(n: usize) -> usize {
    n.clamp(1, MAX_ITEMS)
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ProjectState {
    pub schema_version: u32,
    pub path: String,
    pub mode: Mode,
    /// The first of `running`, for callers that show one item.
    pub current: Option<Current>,
    /// Every item in flight, oldest first. Stored, so launch recovery can
    /// clean up each one after a crash.
    pub running: Vec<Current>,
    /// How many items this project may work on at once, 1 to 3.
    #[serde(default = "one_item")]
    pub max_items: usize,
    /// Item id → failed attempts so far (cleared when it lands or is asked about).
    pub attempts: HashMap<String, u32>,
    /// The item whose merged work waits on the user's folder.
    pub blocked_item: Option<String>,
    /// Last thing worth telling: an error, "Push failed: …".
    pub message: Option<String>,
    /// Was running when Baton last stopped; offer to resume.
    pub resume_offer: bool,
    pub wait_until: Option<i64>,
    /// The report of the last run, in plain text.
    pub report: Option<String>,
}

impl ProjectState {
    /// A file from before `running` existed has only `current`.
    fn upgrade(&mut self) {
        if self.running.is_empty() {
            self.running = self.current.iter().cloned().collect();
        }
    }

    /// Keep `current` the first running item after `running` changed.
    fn set_running(&mut self, running: Vec<Current>) {
        self.current = running.first().cloned();
        self.running = running;
    }

    /// The running entry for `id`, for progress updates.
    fn run_of(&mut self, id: &str) -> Option<&mut Current> {
        self.running.iter_mut().find(|c| c.item_id.eq_ignore_ascii_case(id))
    }
}

/// One item's end, sent from its worker thread to the project loop.
struct Finished {
    id: String,
    attempt: u32,
    outcome: Result<Outcome, String>,
}

/// What wakes a project loop that is waiting with items in flight.
enum Wake {
    /// An item's thread is done.
    Finished(Finished),
    /// Look for an item again: backlog.md changed, or more items may run at once.
    Look,
}

/// Why a project run ends once its last in-flight item is out.
enum End {
    Fail(String),
    Blocked(String),
}

/// What the loop knows about one project run.
#[derive(Default)]
struct Flight {
    /// Item ids in flight, oldest first. Only the loop thread changes it, so
    /// an item is claimed once: it is picked only while not in here.
    busy: Vec<String>,
    end: Option<End>,
    /// Something landed in this run: the app is rebuilt when Open empties.
    landed: bool,
    /// Items that landed in this run, in order, each with its title (for the run report).
    landed_items: Vec<(String, String)>,
    /// Titles of the items taken, by ID.
    titles: HashMap<String, String>,
}

/// What the loop found when it looked for the next item.
enum Pick {
    Item(bookkeeping::Item),
    /// Near the usage limit: start nothing now.
    Held,
    /// Nothing in Open that is not already in flight.
    Empty,
}

/// How often the loop looks again while items run and a usage hold keeps new
/// ones from starting. Otherwise it sleeps until an item ends, backlog.md
/// changes or more items may run at once (`Wake`).
const LOOK_AGAIN: Duration = Duration::from_secs(2);

/// Send `Wake::Look` whenever the project's backlog.md is written. None if the
/// folder cannot be watched: the loop then waits for items to end.
fn watch_backlog(dir: &Path, tx: mpsc::Sender<Wake>) -> Option<notify::RecommendedWatcher> {
    use notify::Watcher;
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(event) = res else { return };
        if event.kind.is_access() {
            return;
        }
        if event.paths.iter().any(|p| p.file_name().is_some_and(|n| n == "backlog.md")) {
            let _ = tx.send(Wake::Look);
        }
    })
    .ok()?;
    watcher.watch(dir, notify::RecursiveMode::NonRecursive).ok()?;
    Some(watcher)
}

// ---------- the manager ----------

struct Live {
    state: ProjectState,
    pause: Arc<AtomicBool>,
    stop: Arc<AtomicBool>,
    /// Wakes the project's loop while it runs.
    wake: Option<mpsc::Sender<Wake>>,
}

pub struct Manager {
    home: PathBuf,
    path_env: String,
    projects: Mutex<HashMap<String, Live>>,
    usage: Mutex<Usage>,
    config: Mutex<Config>,
    slots: (Mutex<usize>, Condvar),
    caffeinate: Mutex<Option<Child>>,
    models_lock: Mutex<()>,
    ratings_lock: Mutex<()>,
    rules_lock: Mutex<()>,
    /// Held from an answer's backlog commit to its log line, and across the reconciler.
    asks_lock: Mutex<()>,
    notify: Box<dyn Fn() + Send + Sync>,
    /// How many times a loop has looked in Open (git and the backlog); tests read it.
    picks: std::sync::atomic::AtomicUsize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub projects: Vec<ProjectState>,
    pub usage: Usage,
    pub config: Config,
}

pub fn baton_home() -> PathBuf {
    if let Ok(h) = std::env::var("BATON_HOME") {
        if !h.is_empty() {
            return PathBuf::from(h);
        }
    }
    let home = std::env::var("HOME").unwrap_or_default();
    PathBuf::from(home).join("Library/Application Support/Baton")
}

fn write_json<T: Serialize>(path: &Path, value: &T) {
    if let Some(dir) = path.parent() {
        let _ = fs::create_dir_all(dir);
    }
    let tmp = path.with_extension("json.tmp");
    if let Ok(text) = serde_json::to_string_pretty(value) {
        if fs::write(&tmp, text).is_ok() {
            let _ = fs::rename(&tmp, path);
        }
    }
}

fn read_json<T: for<'de> Deserialize<'de> + Default>(path: &Path) -> T {
    fs::read_to_string(path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

fn state_file(home: &Path, project: &str) -> PathBuf {
    let name = Path::new(project).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    home.join("projects").join(format!("{name}.json"))
}


pub const SUGGEST_SCHEMA: &str = r#"{"type":"object","properties":{"items":{"type":"array","items":{"type":"object","properties":{"id":{"type":"string"},"model":{"type":"string","enum":["haiku","sonnet","opus","fable"]},"effort":{"type":"string","enum":["low","medium","high"]}},"required":["id","model","effort"]}}},"required":["items"]}"#;

// ---------- the model and effort of each card ----------

pub const MODELS: [&str; 4] = ["haiku", "sonnet", "opus", "fable"];
pub const EFFORTS: [&str; 3] = ["low", "medium", "high"];
pub const DEFAULT_MODEL: &str = "sonnet";
pub const DEFAULT_EFFORT: &str = "medium";
/// The key under which a project's own default is stored, beside the item IDs.
pub const PROJECT_KEY: &str = "*";

/// One card's setting; a missing field means the default.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct CardModel {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effort: Option<String>,
}

/// A change to one card's setting; both None removes it.
#[derive(Clone, Debug, Deserialize)]
pub struct ModelChange {
    pub id: String,
    pub model: Option<String>,
    pub effort: Option<String>,
}

pub type CardModels = std::collections::BTreeMap<String, CardModel>;

fn created_file(home: &Path, project: &str) -> PathBuf {
    let name = Path::new(project).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    home.join("created").join(format!("{name}.json"))
}

fn updated_file(home: &Path, project: &str) -> PathBuf {
    let name = Path::new(project).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    home.join("updated").join(format!("{name}.json"))
}

/// What a card looked like when it last changed, and when (unix seconds).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Stamp {
    pub sig: String,
    pub at: i64,
}

fn ratings_file(home: &Path, project: &str) -> PathBuf {
    let name = Path::new(project).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    home.join("ratings").join(format!("{name}.json"))
}

fn models_file(home: &Path, project: &str) -> PathBuf {
    let name = Path::new(project).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    home.join("models").join(format!("{name}.json"))
}

/// The answer inside `claude -p --output-format json`: `structured_output`, else `result`.
pub fn parse_structured_output(stdout: &str) -> Result<String, String> {
    let v: serde_json::Value =
        serde_json::from_str(stdout.trim()).map_err(|_| "Claude Code gave no answer".to_string())?;
    if v["is_error"].as_bool() == Some(true) {
        return Err(v["result"].as_str().unwrap_or("Claude Code returned an error").to_string());
    }
    if v["structured_output"].is_object() {
        return Ok(v["structured_output"].to_string());
    }
    match v["result"].as_str() {
        Some(r) if serde_json::from_str::<serde_json::Value>(r).map(|x| x.is_object()).unwrap_or(false) => {
            Ok(r.to_string())
        }
        _ => Err("Claude Code gave no structured answer".into()),
    }
}

impl Manager {
    pub fn new(home: PathBuf, path_env: String, notify: Box<dyn Fn() + Send + Sync>) -> Arc<Manager> {
        let mut config: Config = read_json(&home.join("config.json"));
        if config.schema_version == 0 {
            config = Config::default();
        }
        write_json(&home.join("config.json"), &config);
        let usage: Usage = read_json(&home.join("usage.json"));
        Arc::new(Manager {
            home,
            path_env,
            projects: Mutex::new(HashMap::new()),
            usage: Mutex::new(usage),
            config: Mutex::new(config),
            slots: (Mutex::new(0), Condvar::new()),
            caffeinate: Mutex::new(None),
            models_lock: Mutex::new(()),
            ratings_lock: Mutex::new(()),
            rules_lock: Mutex::new(()),
            asks_lock: Mutex::new(()),
            notify,
            picks: Default::default(),
        })
    }

    pub fn home(&self) -> &Path {
        &self.home
    }

    /// One project event into the run log.
    fn log_event(&self, project: &str, event: &str, item: Option<&str>, detail: Option<&str>) {
        let name = runner::project_name(Path::new(project));
        runlog::append(&self.home, &runlog::Entry::Event(runlog::ProjectEvent::new(&name, event, item, detail)));
    }

    /// The model and effort stored for an item, else the project default, else Baton's defaults.
    fn model_for(&self, project: &str, id: &str) -> (String, String) {
        let all = self.card_models(project);
        let found = all.iter().find(|(k, _)| k.eq_ignore_ascii_case(id)).map(|(_, v)| v.clone()).unwrap_or_default();
        let base = all.get(PROJECT_KEY).cloned().unwrap_or_default();
        (
            found.model.or(base.model).unwrap_or_else(|| DEFAULT_MODEL.into()),
            found.effort.or(base.effort).unwrap_or_else(|| DEFAULT_EFFORT.into()),
        )
    }

    /// Every stored card setting of a project, by item ID.
    /// Creation times Baton recorded itself, by card key (ID or `note:<text>`).
    pub fn created_records(&self, project: &str) -> HashMap<String, i64> {
        let _g = self.models_lock.lock().unwrap();
        read_json(&created_file(&self.home, project))
    }

    /// Add creation times; an existing record is kept (the first time wins).
    pub fn record_created(&self, project: &str, entries: HashMap<String, i64>) {
        let _g = self.models_lock.lock().unwrap();
        let path = created_file(&self.home, project);
        let mut all: HashMap<String, i64> = read_json(&path);
        for (k, v) in entries {
            all.entry(k).or_insert(v);
        }
        write_json(&path, &all);
        (self.notify)();
    }

    /// Every rating of a project, by rating key.
    pub fn get_ratings(&self, project: &str) -> Ratings {
        let _g = self.ratings_lock.lock().unwrap();
        read_json(&ratings_file(&self.home, project))
    }

    /// Store a rating, or with None remove it; validated, one atomic write.
    pub fn set_rating(&self, project: &str, key: &str, rating: Option<RatingInput>) -> Result<(), String> {
        let key = key.trim();
        if key.is_empty() {
            return Err("A rating needs a key".into());
        }
        let built = match rating {
            Some(input) => ratings::build(input, runlog::now())?,
            None => None,
        };
        {
            let _g = self.ratings_lock.lock().unwrap();
            let path = ratings_file(&self.home, project);
            let mut all: Ratings = read_json(&path);
            match built {
                Some(r) => all.insert(key.to_string(), r),
                None => all.remove(key),
            };
            write_json(&path, &all);
        }
        (self.notify)();
        Ok(())
    }

    /// The finished run to ask about next, if any.
    pub fn pending_rating(&self, project: &str) -> Option<PendingRating> {
        let all = self.get_ratings(project);
        ratings::pending(&self.home, Path::new(project), &all, runlog::now())
    }

    /// Model proposals for one project (a folder name), or for all.
    pub fn model_proposals(&self, project: Option<&str>) -> Vec<Proposal> {
        let _g = self.rules_lock.lock().unwrap();
        proposals::proposals(&self.home, project)
    }

    /// Accept or reject a proposal; remembered in the project's rules file.
    pub fn decide_proposal(&self, proposal: &Proposal, accept: bool) -> Result<(), String> {
        let name = Path::new(&proposal.project).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        if name.is_empty() || proposal.item_type.is_empty() || !MODELS.contains(&proposal.from.as_str()) || !MODELS.contains(&proposal.to.as_str()) {
            return Err("That proposal is not valid".into());
        }
        {
            let _g = self.rules_lock.lock().unwrap();
            let mut rules = proposals::read_rules(&self.home, &name);
            proposals::decide(&mut rules, proposal, accept, runlog::now());
            write_json(&proposals::rules_file(&self.home, &name), &rules);
        }
        (self.notify)();
        Ok(())
    }

    /// The accepted model rules of a project (its path).
    pub fn model_rules(&self, project: &str) -> Vec<Accepted> {
        let name = Path::new(project).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        let _g = self.rules_lock.lock().unwrap();
        proposals::read_rules(&self.home, &name).accepted
    }

    pub fn card_models(&self, project: &str) -> CardModels {
        let _g = self.models_lock.lock().unwrap();
        read_json(&models_file(&self.home, project))
    }

    /// Store, or with both None remove, settings; one atomic write.
    pub fn set_card_models(&self, project: &str, changes: &[ModelChange]) -> Result<(), String> {
        let valid = |v: &Option<String>, allowed: &[&str], what: &str| match v {
            Some(x) if !allowed.contains(&x.as_str()) => Err(format!("Unknown {what}: {x}")),
            _ => Ok(()),
        };
        for c in changes {
            if c.id.trim().is_empty() {
                return Err("A card needs an ID".into());
            }
            valid(&c.model, &MODELS, "model")?;
            valid(&c.effort, &EFFORTS, "effort")?;
        }
        {
            let _g = self.models_lock.lock().unwrap();
            let path = models_file(&self.home, project);
            let mut all: CardModels = read_json(&path);
            for c in changes {
                all.retain(|k, _| !k.eq_ignore_ascii_case(&c.id));
                if c.model.is_some() || c.effort.is_some() {
                    all.insert(c.id.trim().to_string(), CardModel { model: c.model.clone(), effort: c.effort.clone() });
                }
            }
            write_json(&path, &all);
        }
        (self.notify)();
        Ok(())
    }

    pub fn set_card_model(&self, project: &str, id: &str, model: Option<String>, effort: Option<String>) -> Result<(), String> {
        self.set_card_models(project, &[ModelChange { id: id.to_string(), model, effort }])
    }

    /// The settings for one item's run: the agent command carries that item's model and effort.
    fn settings_for(&self, project: &str, id: &str) -> Settings {
        let cfg = self.config.lock().unwrap().clone();
        let agent_cmd = if cfg.agent_cmd.is_empty() {
            let (model, effort) = self.model_for(project, id);
            runner::claude_cmd(&self.claude_path(), &model, &effort, runner::verify_command(Path::new(project)).as_deref())
        } else {
            cfg.agent_cmd
        };
        Settings {
            home: self.home.clone(),
            agent_cmd,
            path_env: self.path_env.clone(),
            verify_timeout: Duration::from_secs(15 * 60),
            install_timeout: Duration::from_secs(10 * 60),
            stall_timeout: Duration::from_secs(10 * 60),
            agent_timeout: Duration::from_secs(90 * 60),
        }
    }

    fn claude_path(&self) -> String {
        Command::new("/bin/sh")
            .args(["-c", "command -v claude"])
            .env("PATH", &self.path_env)
            .output()
            .ok()
            .and_then(|o| String::from_utf8(o.stdout).ok())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "claude".into())
    }

    /// Claude Code must be logged in with the plan before anything starts.
    fn check_agent(&self) -> Result<(), String> {
        if !self.config.lock().unwrap().agent_cmd.is_empty() {
            return Ok(());
        }
        let mut cmd = Command::new(self.claude_path());
        cmd.args(["auth", "status"]).env("PATH", &self.path_env).stdin(Stdio::null());
        for (k, _) in std::env::vars() {
            if k.starts_with("ANTHROPIC_") || k.starts_with("CLAUDE") {
                cmd.env_remove(k);
            }
        }
        let out = cmd.output().map_err(|_| "Claude Code (`claude`) was not found on PATH".to_string())?;
        let v: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap_or_default();
        if v["loggedIn"].as_bool() != Some(true) {
            return Err("Claude Code is not logged in: run `claude auth login` in Terminal".into());
        }
        Ok(())
    }

    // ----- state -----

    fn with_live<T>(&self, project: &str, f: impl FnOnce(&mut Live) -> T) -> T {
        let mut map = self.projects.lock().unwrap();
        let live = map.entry(project.to_string()).or_insert_with(|| {
            let mut state: ProjectState = read_json(&state_file(&self.home, project));
            state.schema_version = 1;
            state.max_items = clamp_items(state.max_items);
            state.upgrade();
            state.path = project.to_string();
            Live { state, pause: Arc::new(AtomicBool::new(false)), stop: Arc::new(AtomicBool::new(false)), wake: None }
        });
        let out = f(live);
        write_json(&state_file(&self.home, project), &live.state);
        out
    }

    fn update(&self, project: &str, f: impl FnOnce(&mut ProjectState)) {
        self.with_live(project, |l| f(&mut l.state));
        (self.notify)();
    }

    pub fn snapshot(&self, projects: &[String]) -> Snapshot {
        for p in projects {
            self.with_live(p, |_| ());
        }
        self.refresh_statusline_usage();
        let map = self.projects.lock().unwrap();
        Snapshot {
            projects: map.values().map(|l| l.state.clone()).collect(),
            usage: self.usage.lock().unwrap().clone(),
            config: self.config.lock().unwrap().clone(),
        }
    }

    /// The project's mode now (Stopped for one Baton has not met).
    pub fn mode_of(&self, project: &str) -> Mode {
        self.with_live(project, |l| l.state.mode.clone())
    }

    // ----- updated stamps -----

    pub fn card_updated(&self, project: &str) -> HashMap<String, Stamp> {
        let _g = self.models_lock.lock().unwrap();
        read_json(&updated_file(&self.home, project))
    }

    /// Merge stamps (a given entry replaces the stored one) and forget `drop` keys; one atomic write.
    pub fn record_updated(&self, project: &str, entries: HashMap<String, Stamp>, drop: &[String]) {
        {
            let _g = self.models_lock.lock().unwrap();
            let path = updated_file(&self.home, project);
            let mut all: HashMap<String, Stamp> = read_json(&path);
            for k in drop {
                all.remove(k);
            }
            all.extend(entries);
            write_json(&path, &all);
        }
        (self.notify)();
    }

    fn refresh_statusline_usage(&self) {
        if let Some(tap) = read_statusline_usage(&self.home.join("usage-statusline.json")) {
            let mut u = self.usage.lock().unwrap();
            if tap.as_of > u.as_of {
                let warning = u.warning_until;
                *u = tap;
                u.warning_until = warning;
                write_json(&self.home.join("usage.json"), &*u);
            }
        }
    }

    /// Ask Claude Code for the plan's usage (`/usage` costs no model call).
    pub fn poll_usage(&self) -> Result<(), String> {
        if !self.config.lock().unwrap().agent_cmd.is_empty() {
            return Err("A stand-in agent is set; there is no Claude Code to ask".into());
        }
        let mut cmd = Command::new(self.claude_path());
        cmd.args(["-p", "/usage", "--output-format", "json", "--strict-mcp-config"])
            .env("PATH", &self.path_env)
            .current_dir(&self.home)
            .stdin(Stdio::null());
        for (k, _) in std::env::vars() {
            if k.starts_with("ANTHROPIC_") || k.starts_with("CLAUDE") {
                cmd.env_remove(k);
            }
        }
        let out = cmd.output().map_err(|e| format!("Could not run claude: {e}"))?;
        let v: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap_or_default();
        let (five, week) = parse_usage_text(v["result"].as_str().unwrap_or(""));
        if five.is_none() && week.is_none() {
            return Err("Claude Code's /usage gave no numbers".into());
        }
        {
            let mut guard = self.usage.lock().unwrap();
            let u = &mut *guard;
            let at = now();
            for (w, p) in [(&mut u.five_hour, five), (&mut u.seven_day, week)] {
                if p.is_some() {
                    w.pct = p;
                    // Keep a known reset time only while it is still ahead.
                    if w.resets_at.map(|r| r <= at).unwrap_or(false) {
                        w.resets_at = None;
                    }
                }
            }
            u.as_of = Some(at);
            u.source = Some("/usage".into());
            write_json(&self.home.join("usage.json"), &*guard);
        }
        (self.notify)();
        Ok(())
    }

    /// One tool-less Haiku call with a JSON schema; the structured answer as a JSON string.
    fn ask_haiku(&self, dir: &str, prompt: &str, schema: &str, what: &str) -> Result<String, String> {
        if !self.config.lock().unwrap().agent_cmd.is_empty() {
            return Err(format!("A stand-in agent is set; {what} needs Claude Code"));
        }
        let mut cmd = Command::new(self.claude_path());
        cmd.args(["-p", prompt, "--output-format", "json", "--json-schema", schema])
            .args(["--model", "haiku", "--strict-mcp-config", "--tools", ""])
            .env("PATH", &self.path_env)
            .current_dir(dir)
            .stdin(Stdio::null());
        for (k, _) in std::env::vars() {
            if k.starts_with("ANTHROPIC_") || k.starts_with("CLAUDE") {
                cmd.env_remove(k);
            }
        }
        let out = cmd.output().map_err(|e| format!("Could not run claude: {e}"))?;
        parse_structured_output(&String::from_utf8_lossy(&out.stdout))
    }

    /// One model call proposing a model and effort per card.
    pub fn suggest_models(&self, dir: &str, prompt: &str) -> Result<String, String> {
        self.ask_haiku(dir, prompt, SUGGEST_SCHEMA, "suggesting models")
    }

    /// Poll usage now and every 10 minutes.
    pub fn start_usage_poller(self: &Arc<Self>) {
        let me = self.clone();
        std::thread::spawn(move || loop {
            let _ = me.poll_usage();
            std::thread::sleep(Duration::from_secs(10 * 60));
        });
    }

    pub fn set_config(&self, c: Config) {
        write_json(&self.home.join("config.json"), &c);
        *self.config.lock().unwrap() = c;
        self.slots.1.notify_all();
        (self.notify)();
    }

    // ----- recovery -----

    /// On launch: nothing runs. Leftover worktrees get their WIP committed,
    /// projects that were running come back paused with a resume offer.
    pub fn recover(&self, projects: &[String]) {
        for p in projects {
            let mut state: ProjectState = read_json(&state_file(&self.home, p));
            state.upgrade();
            let was_running = matches!(state.mode, Mode::Running | Mode::Pausing | Mode::WaitingLimit | Mode::WaitingSlot);
            for cur in &state.running {
                self.log_event(p, "crash_recovery", Some(&cur.item_id), None);
                let _ = runner::cleanup_after_crash(Path::new(p), &cur.item_id);
            }
            self.with_live(p, |l| {
                l.state.set_running(Vec::new());
                if was_running {
                    l.state.mode = Mode::Stopped;
                    l.state.resume_offer = true;
                }
                if l.state.mode == Mode::Blocked {
                    // Retried by the next Start.
                    l.state.mode = Mode::Stopped;
                }
            });
            self.reconcile(p);
        }
    }

    // ----- Start / Pause -----

    pub fn start(self: &Arc<Self>, project: &str) -> Result<(), String> {
        let path = PathBuf::from(project);
        runner::verify_command(&path).ok_or("AGENTS.md on main has no `Verify: \\`command\\`` line, so Baton cannot check the work")?;
        self.check_agent()?;
        let already = self.with_live(project, |l| {
            if matches!(l.state.mode, Mode::Running | Mode::Pausing | Mode::WaitingLimit | Mode::WaitingSlot) {
                l.pause.store(false, Ordering::SeqCst);
                if l.state.mode == Mode::Pausing {
                    l.state.mode = Mode::Running;
                }
                return true;
            }
            l.pause.store(false, Ordering::SeqCst);
            l.stop.store(false, Ordering::SeqCst);
            l.state.mode = Mode::Running;
            l.state.message = None;
            l.state.report = None;
            l.state.resume_offer = false;
            false
        });
        (self.notify)();
        if already {
            return Ok(());
        }
        self.log_event(project, "start", None, None);
        let me = self.clone();
        let project = project.to_string();
        std::thread::spawn(move || {
            me.keep_awake(true);
            let result = me.project_loop(&project);
            me.update(&project, |s| {
                s.set_running(Vec::new());
                if s.mode != Mode::Blocked {
                    s.mode = Mode::Stopped;
                }
                s.wait_until = None;
                if let Err(e) = result {
                    s.message = Some(e);
                }
            });
            me.keep_awake(false);
        });
        Ok(())
    }

    /// Finish every item in flight, start nothing new.
    pub fn pause(&self, project: &str) {
        if self.is_running(project) {
            self.log_event(project, "pause", None, None);
        }
        self.with_live(project, |l| {
            l.pause.store(true, Ordering::SeqCst);
            if l.state.mode == Mode::Running && l.state.current.is_some() {
                l.state.mode = Mode::Pausing;
            }
        });
        self.slots.1.notify_all();
        (self.notify)();
    }

    /// Stop now: every agent in flight is interrupted, its work stays on its branch.
    pub fn stop_now(&self, project: &str) {
        if self.is_running(project) {
            self.log_event(project, "stop_now", None, None);
        }
        self.with_live(project, |l| {
            l.pause.store(true, Ordering::SeqCst);
            l.stop.store(true, Ordering::SeqCst);
        });
        self.slots.1.notify_all();
        (self.notify)();
    }

    fn flags(&self, project: &str) -> (Arc<AtomicBool>, Arc<AtomicBool>) {
        self.with_live(project, |l| (l.pause.clone(), l.stop.clone()))
    }

    /// Wait for a free slot (max parallel projects); false if paused meanwhile.
    fn take_slot(&self, project: &str, pause: &AtomicBool) -> bool {
        let (lock, cv) = &self.slots;
        let mut running = lock.lock().unwrap();
        let mut said = false;
        loop {
            if pause.load(Ordering::SeqCst) {
                return false;
            }
            let max = self.config.lock().unwrap().max_parallel.max(1);
            if *running < max {
                *running += 1;
                if said {
                    drop(running);
                    self.update(project, |s| s.mode = Mode::Running);
                }
                return true;
            }
            if !said {
                said = true;
                drop(running);
                self.update(project, |s| s.mode = Mode::WaitingSlot);
                running = lock.lock().unwrap();
            }
            running = cv.wait_timeout(running, Duration::from_secs(2)).unwrap().0;
        }
    }

    fn give_slot(&self) {
        let (lock, cv) = &self.slots;
        *lock.lock().unwrap() -= 1;
        cv.notify_all();
    }

    /// Sleep until `until` (Unix seconds), waking early on pause.
    fn wait(&self, until: i64, pause: &AtomicBool) {
        while now() < until && !pause.load(Ordering::SeqCst) {
            std::thread::sleep(Duration::from_secs(1));
        }
    }

    /// The project's run: keeps up to `max_items` items in flight, each on its
    /// own thread, and ends once none is in flight and none may start.
    fn project_loop(&self, project: &str) -> Result<(), String> {
        let mut run = Flight::default();
        let result = self.project_loop_run(project, &mut run);
        self.report(project, &run, &result);
        result
    }

    /// The run report (develop process, section 6): what landed, which items wait
    /// for Amit, what is in the Inbox and what is not pushed. Plain text, kept in
    /// the run log as a `run_report` event and in the project's state.
    fn report(&self, project: &str, run: &Flight, result: &Result<(), String>) {
        let path = Path::new(project);
        let name = runner::project_name(path);
        let backlog = runner::main_backlog(path).unwrap_or_default();
        let mut lines = vec![format!("Run report for {name}")];
        if run.landed_items.is_empty() {
            lines.push("Landed: nothing".to_string());
        } else {
            lines.push("Landed:".to_string());
            lines.extend(run.landed_items.iter().map(|(id, title)| format!("  {id} {title}")));
        }
        let waiting = bookkeeping::needs_input_items(&backlog);
        if waiting.is_empty() {
            lines.push("Questions for Amit: none".to_string());
        } else {
            lines.push("Questions for Amit:".to_string());
            lines.extend(waiting.iter().map(|(id, q)| format!("  {id}: {q}")));
        }
        lines.push(format!("Inbox: {}", bookkeeping::count_inbox(&backlog)));
        lines.push(format!("Open items left: {}", bookkeeping::count_open(&backlog)));
        let unpushed = runner::not_pushed(path);
        lines.push(if unpushed.is_empty() { "Not pushed: nothing".to_string() } else { format!("Not pushed: {}", unpushed.join(", ")) });
        if let Err(e) = result {
            lines.push(format!("Stopped: {e}"));
        }
        lines.push("What should I do differently next time?".to_string());
        let text = lines.join("\n");
        self.log_event(project, "run_report", None, Some(&text));
        let summary = format!(
            "Run ended: {} landed, {} with a question, Inbox {}{}",
            run.landed_items.len(),
            waiting.len(),
            bookkeeping::count_inbox(&backlog),
            if unpushed.is_empty() { String::new() } else { format!(", not pushed: {}", unpushed.join(", ")) }
        );
        self.update(project, |s| {
            s.report = Some(text);
            if result.is_ok() && s.mode != Mode::Blocked {
                s.message = Some(summary);
            }
        });
    }

    fn project_loop_run(&self, project: &str, run: &mut Flight) -> Result<(), String> {
        let path = PathBuf::from(project);
        let (pause, stop) = self.flags(project);

        // Merged work that waited on the folder goes first.
        if let Some(id) = self.with_live(project, |l| l.state.blocked_item.clone()) {
            match runner::retry_blocked(&path, &id) {
                Ok(Outcome::Blocked { message }) => {
                    self.update(project, |s| {
                        s.mode = Mode::Blocked;
                        s.message = Some(message);
                    });
                    return Ok(());
                }
                Ok(Outcome::Done { push_error, .. }) => {
                    run.landed = true;
                    run.landed_items.push((id.clone(), String::new()));
                    self.update(project, |s| s.blocked_item = None);
                    if let Some(e) = push_error {
                        return Err(format!("Push failed: {e}"));
                    }
                }
                Ok(_) => {}
                Err(e) => {
                    self.update(project, |s| s.blocked_item = None);
                    self.update(project, |s| s.message = Some(e));
                }
            }
        }

        let (tx, rx) = mpsc::channel::<Wake>();
        self.with_live(project, |l| l.wake = Some(tx.clone()));
        let _watch = watch_backlog(&path, tx.clone());
        let mut held = false;
        let result = std::thread::scope(|scope| loop {
            if run.busy.is_empty() {
                match run.end.take() {
                    Some(End::Fail(e)) => return Err(e),
                    Some(End::Blocked(message)) => {
                        self.update(project, |s| {
                            s.mode = Mode::Blocked;
                            s.message = Some(message);
                        });
                        return Ok(());
                    }
                    None if pause.load(Ordering::SeqCst) => return Ok(()),
                    None => {}
                }
            }
            if run.end.is_none() && !pause.load(Ordering::SeqCst) && run.busy.len() < self.max_items(project) {
                let picked = self.pick(project, &path, run, &pause);
                held = matches!(picked, Ok(Pick::Held));
                match picked {
                    Ok(Pick::Item(item)) => {
                        // The project holds one slot while anything is in flight.
                        if run.busy.is_empty() && !self.take_slot(project, &pause) {
                            return Ok(());
                        }
                        run.titles.insert(item.id.clone(), item.text.clone());
                        let attempt = self.claim(project, run, &item.id);
                        let (tx, path, stop) = (tx.clone(), &path, &*stop);
                        scope.spawn(move || {
                            let outcome = std::panic::catch_unwind(AssertUnwindSafe(|| self.run_one(project, path, &item.id, attempt, stop)))
                                .unwrap_or_else(|_| Err("the run crashed".into()));
                            let _ = tx.send(Wake::Finished(Finished { id: item.id, attempt, outcome }));
                        });
                        continue;
                    }
                    Ok(Pick::Empty) if run.busy.is_empty() => {
                        self.update(project, |s| s.message = None);
                        if run.landed {
                            self.ship_app(project, &stop);
                        }
                        return Ok(());
                    }
                    Ok(_) => {}
                    Err(e) => self.end(project, run, End::Fail(e)),
                }
            }
            if run.busy.is_empty() {
                continue;
            }
            // Only a usage hold is looked at again on a timer; anything else
            // that could start an item sends a wake.
            let woke = if held { rx.recv_timeout(LOOK_AGAIN).ok() } else { rx.recv().ok() };
            let mut done = Vec::new();
            done.extend(woke);
            done.extend(rx.try_iter());
            for wake in done {
                if let Wake::Finished(f) = wake {
                    self.reap(project, &path, &stop, run, f);
                }
            }
        });
        self.with_live(project, |l| l.wake = None);
        result
    }

    /// Read each time round, so a change applies at the next pick. A plain
    /// read: `with_live` would rewrite the state file every few seconds.
    ///
    /// A run takes one item at a time per project (develop process, section 6),
    /// whatever the stored setting says.
    fn max_items(&self, _project: &str) -> usize {
        1
    }

    /// The first item in Open on main that is not in flight, after committing
    /// board edits. Near the usage limit nothing starts; with nothing in flight
    /// the hold is waited out here.
    fn pick(&self, project: &str, path: &Path, run: &Flight, pause: &AtomicBool) -> Result<Pick, String> {
        let hold = {
            self.refresh_statusline_usage();
            let u = self.usage.lock().unwrap().clone();
            hold_reason(&u, &self.config.lock().unwrap(), now())
        };
        if let Some((why, until)) = hold {
            if run.busy.is_empty() {
                let until = until.unwrap_or(now() + 15 * 60) + 120;
                self.log_event(project, "hold_start", None, Some(&why));
                self.update(project, |s| {
                    s.mode = Mode::WaitingLimit;
                    s.wait_until = Some(until);
                    s.message = Some(format!("Holding: {why}"));
                });
                self.wait(until, pause);
                self.log_event(project, "hold_end", None, None);
                self.update(project, |s| {
                    s.wait_until = None;
                    s.message = None;
                    if s.mode == Mode::WaitingLimit {
                        s.mode = Mode::Running;
                    }
                });
            }
            return Ok(Pick::Held);
        }
        self.picks.fetch_add(1, Ordering::SeqCst);
        // Fetch, push what GitHub lacks, and refuse a folder with uncommitted files.
        runner::prepare(path)?;
        self.reconcile(project);
        let backlog = runner::main_backlog(path)?;
        let changelog = runner::git_run(path, &["show", "main:changelog.md"]).unwrap_or_default();
        Ok(match bookkeeping::next_to_build(&backlog, &changelog, &run.busy) {
            Some(item) => Pick::Item(item),
            None => Pick::Empty,
        })
    }

    /// Put an item in flight (after the others) and return its attempt number.
    fn claim(&self, project: &str, run: &mut Flight, id: &str) -> u32 {
        run.busy.push(id.to_string());
        let attempt = self.with_live(project, |l| *l.state.attempts.get(id).unwrap_or(&0)) + 1;
        self.update(project, |s| {
            let mut running = s.running.clone();
            running.push(Current { item_id: id.to_string(), phase: "start".into(), detail: String::new(), attempt, started_at: now() });
            s.set_running(running);
        });
        attempt
    }

    /// One item, on its worker thread; its progress goes to its own entry.
    fn run_one(&self, project: &str, path: &Path, id: &str, attempt: u32, stop: &AtomicBool) -> Result<Outcome, String> {
        let settings = self.settings_for(project, id);
        let stop_fn = || stop.load(Ordering::SeqCst);
        let mut progress = |phase: &str, detail: &str| {
            self.update(project, |s| {
                if let Some(c) = s.run_of(id) {
                    c.phase = phase.to_string();
                    c.detail = detail.to_string();
                }
                s.current = s.running.first().cloned();
            });
        };
        let usage_home = self.home.clone();
        let mut usage = |v: &serde_json::Value| {
            let mut u = self.usage.lock().unwrap();
            apply_rate_event(&mut u, v, now());
            write_json(&usage_home.join("usage.json"), &*u);
        };
        let (model, effort) = self.model_for(project, id);
        let usage_pct = || {
            let u = self.usage.lock().unwrap();
            runlog::UsagePct { five_hour: u.five_hour.pct, seven_day: u.seven_day.pct }
        };
        let mut run = ItemRun { settings: &settings, project: path, id, attempt, stop: &stop_fn, progress: &mut progress, usage: &mut usage, model, effort, usage_pct: &usage_pct };
        runner::run_item(&mut run)
    }

    /// Take in an item that ended: free its place, then act on how it went.
    fn reap(&self, project: &str, path: &Path, stop: &AtomicBool, run: &mut Flight, done: Finished) {
        let Finished { id, attempt, outcome } = done;
        run.busy.retain(|b| !b.eq_ignore_ascii_case(&id));
        if run.busy.is_empty() {
            self.give_slot();
        }
        self.update(project, |s| {
            let left = s.running.iter().filter(|c| !c.item_id.eq_ignore_ascii_case(&id)).cloned().collect();
            s.set_running(left);
        });

        match outcome {
            Err(e) => self.end(project, run, End::Fail(format!("{id}: {e}"))),
            Ok(Outcome::Done { push_error, .. }) => {
                run.landed = true;
                let title = run.titles.get(&id).cloned().unwrap_or_default();
                run.landed_items.push((id.clone(), title));
                self.update(project, |s| {
                    s.attempts.remove(&id);
                });
                if let Some(e) = push_error {
                    self.end(project, run, End::Fail(format!("Push failed: {e}")));
                }
            }
            Ok(Outcome::NeedsInput { .. }) => self.update(project, |s| {
                s.attempts.remove(&id);
            }),
            Ok(Outcome::Interrupted { limited: true, resets_at, .. }) => {
                // Holds every start (this project's and others') until the reset.
                let until = resets_at.unwrap_or(now() + 30 * 60) + 120;
                let mut u = self.usage.lock().unwrap();
                u.warning_until = Some(until);
                write_json(&self.home.join("usage.json"), &*u);
            }
            Ok(Outcome::Interrupted { reason, .. }) => {
                if !stop.load(Ordering::SeqCst) {
                    self.update(project, |s| {
                        s.attempts.insert(id.clone(), attempt);
                        s.message = Some(format!("{id}: {reason}; retrying"));
                    });
                }
            }
            Ok(Outcome::Blocked { message }) => {
                if self.with_live(project, |l| l.state.blocked_item.is_some()) {
                    // Only one item can wait on the folder: this one runs again later.
                    let _ = runner::requeue_blocked(path, &id);
                } else {
                    self.update(project, |s| s.blocked_item = Some(id.clone()));
                }
                self.end(project, run, End::Blocked(message));
            }
        }
    }

    /// Start nothing more; the run ends this way once the items still in
    /// flight are out. The first reason wins.
    fn end(&self, project: &str, run: &mut Flight, end: End) {
        if run.end.is_some() {
            return;
        }
        if !run.busy.is_empty() {
            let (End::Fail(message) | End::Blocked(message)) = &end;
            let message = message.clone();
            self.update(project, |s| {
                s.mode = Mode::Pausing;
                s.message = Some(message);
            });
        }
        run.end = Some(end);
    }

    // ----- Needs you -----

    /// Amit's answer: written under the item's last question; the item keeps its place.
    pub fn answer(&self, project: &str, id: &str, answer: &str) -> Result<runner::Landed, String> {
        let a = answer.trim();
        if a.is_empty() {
            return Err("empty answer".into());
        }
        let landed = {
            let _g = self.asks_lock.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
            let landed = crate::backlog_ops::run(Path::new(project), &crate::backlog_ops::Action::Answer { id: id.to_string(), answer: a.to_string() })?;
            let name = runner::project_name(Path::new(project));
            let open = asks::open_asks(&asks::read(&self.home), &name);
            let ask = open.iter().find(|o| o.item.eq_ignore_ascii_case(id));
            let line = asks::resolve_line(&name, id, "answered_in_app", a, ask, now());
            asks::append(&self.home, &asks::AskLine::Resolved(line));
            landed
        };
        (self.notify)();
        Ok(landed)
    }

    /// Log a `resolved` line for every open ask whose item stopped waiting
    /// without an in-app answer (edited, parked, finished or removed by hand).
    /// Cheap when nothing is open; read errors end it quietly.
    pub fn reconcile(&self, project: &str) {
        let _g = self.asks_lock.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let path = Path::new(project);
        let name = runner::project_name(path);
        let open = asks::open_asks(&asks::read(&self.home), &name);
        if open.is_empty() {
            return;
        }
        // Folder files while `main` is checked out, so hand edits show before they are committed.
        let on_main = runner::git_run(path, &["symbolic-ref", "-q", "HEAD"]).is_ok_and(|h| h == "refs/heads/main");
        let (backlog, changelog) = if on_main {
            let Ok(b) = fs::read_to_string(path.join("backlog.md")) else { return };
            (b, fs::read_to_string(path.join("changelog.md")).unwrap_or_default())
        } else {
            let Ok(b) = runner::main_backlog(path) else { return };
            (b, runner::git_run(path, &["show", "main:changelog.md"]).unwrap_or_default())
        };
        let at = now();
        for (ask, how, answer) in asks::reconcile(&open, &backlog, &changelog) {
            let line = asks::resolve_line(&name, &ask.item, how, &answer, Some(&ask), at);
            asks::append(&self.home, &asks::AskLine::Resolved(line));
        }
    }

    /// Rebuild a `platform: macos` project's app (ship.rs) and say how it went.
    /// For Baton itself: wait until no other project is busy, then restart.
    fn ship_app(&self, project: &str, stop: &AtomicBool) {
        let path = PathBuf::from(project);
        if crate::ship::platform(&path).as_deref() != Some("macos") {
            return;
        }
        self.update(project, |s| s.message = Some("Building the app".into()));
        let settings = self.settings_for(project, "");
        let log = self.home.join("runs").join(runner::project_name(&path)).join("build.log");
        let _ = fs::create_dir_all(log.parent().unwrap());
        let shipped = match crate::ship::ship(&settings, &path, &log) {
            Ok(s) => s,
            Err(e) => return self.update(project, |s| s.message = Some(format!("App build failed: {e}"))),
        };
        let Some(app) = shipped.restart_self else {
            let msg = if shipped.reopened {
                format!("{} updated and reopened", shipped.name)
            } else {
                let at = shipped.places.iter().map(|p| p.display().to_string()).collect::<Vec<_>>().join(", ");
                format!("{} updated: {at}", shipped.name)
            };
            return self.update(project, |s| s.message = Some(msg));
        };
        while self.others_busy(project) {
            if stop.load(Ordering::SeqCst) {
                return self.update(project, |s| s.message = Some("Baton is updated: quit and reopen it to use it".into()));
            }
            self.update(project, |s| s.message = Some("Baton is updated: restarting when other projects finish".into()));
            std::thread::sleep(Duration::from_secs(10));
        }
        self.update(project, |s| {
            s.mode = Mode::Stopped;
            s.set_running(Vec::new());
            s.message = Some("Baton was rebuilt and reopened".into());
        });
        crate::ship::restart_self(&app);
    }

    /// Another project is running, pausing or waiting.
    fn others_busy(&self, project: &str) -> bool {
        self.projects.lock().unwrap().iter().any(|(p, l)| p != project && !matches!(l.state.mode, Mode::Stopped | Mode::Blocked))
    }

    pub fn is_running(&self, project: &str) -> bool {
        self.projects
            .lock()
            .unwrap()
            .get(project)
            .map(|l| !matches!(l.state.mode, Mode::Stopped))
            .unwrap_or(false)
    }

    // ----- sleep -----

    fn keep_awake(&self, on: bool) {
        let mut c = self.caffeinate.lock().unwrap();
        let any = self.projects.lock().unwrap().values().any(|l| l.state.mode != Mode::Stopped);
        if on && c.is_none() {
            *c = Command::new("/usr/bin/caffeinate")
                .args(["-i", "-w", &std::process::id().to_string()])
                .spawn()
                .ok();
        } else if !on && !any {
            if let Some(mut child) = c.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn structured_output_is_the_answer() {
        let ok = r#"{"is_error":false,"result":"","structured_output":{"type":"bug","group":null,"text":"x","letter":"B","duplicateOf":null}}"#;
        let got: serde_json::Value = serde_json::from_str(&parse_structured_output(ok).unwrap()).unwrap();
        assert_eq!(got["type"], "bug");
        let as_text = r#"{"result":"{\"type\":\"ux\"}"}"#;
        assert_eq!(parse_structured_output(as_text).unwrap(), r#"{"type":"ux"}"#);
        assert!(parse_structured_output(r#"{"is_error":true,"result":"Not logged in"}"#).unwrap_err().contains("Not logged in"));
        assert!(parse_structured_output("nope").is_err());
    }

    #[test]
    fn card_models_store_validate_and_clear() {
        let tmp = tempfile::tempdir().unwrap();
        let m = Manager::new(tmp.path().join("home"), String::new(), Box::new(|| {}));
        let p = tmp.path().join("projects/demo").to_string_lossy().to_string();
        assert!(m.card_models(&p).is_empty());
        m.set_card_model(&p, "T1", Some("opus".into()), Some("high".into())).unwrap();
        m.set_card_model(&p, "T2", Some("haiku".into()), None).unwrap();
        let all = m.card_models(&p);
        assert_eq!(all["T1"], CardModel { model: Some("opus".into()), effort: Some("high".into()) });
        assert_eq!(all["T2"].effort, None);
        assert!(tmp.path().join("home/models/demo.json").exists());
        assert!(!tmp.path().join("home/models/demo.json.tmp").exists());
        assert!(m.set_card_model(&p, "T1", Some("gpt".into()), None).unwrap_err().contains("Unknown model"));
        assert!(m.set_card_model(&p, "T1", None, Some("max".into())).unwrap_err().contains("Unknown effort"));
        assert_eq!(m.card_models(&p)["T1"].model.as_deref(), Some("opus"));
        m.set_card_model(&p, "t1", None, None).unwrap();
        assert!(!m.card_models(&p).contains_key("T1"));
        assert!(m.card_models(&p).contains_key("T2"));
    }

    #[test]
    fn model_rules_store_accept_and_reject() {
        let tmp = tempfile::tempdir().unwrap();
        let m = Manager::new(tmp.path().join("home"), String::new(), Box::new(|| {}));
        let p = Proposal { project: "demo".into(), item_type: "bug".into(), from: "haiku".into(), to: "sonnet".into(), runs: 9, failed: 4, avg_rating: None, key: "bug:haiku".into() };
        assert!(m.model_rules("/x/demo").is_empty());
        m.decide_proposal(&p, true).unwrap();
        let rules = m.model_rules("/x/demo");
        assert_eq!((rules.len(), rules[0].to.as_str()), (1, "sonnet"));
        assert!(tmp.path().join("home/model-rules/demo.json").exists());
        assert!(m.decide_proposal(&Proposal { to: "gpt".into(), ..p }, true).is_err());
    }

    #[test]
    fn ratings_store_validate_and_clear() {
        let tmp = tempfile::tempdir().unwrap();
        let m = Manager::new(tmp.path().join("home"), String::new(), Box::new(|| {}));
        let p = tmp.path().join("projects/demo").to_string_lossy().to_string();
        assert!(m.get_ratings(&p).is_empty());
        let input = RatingInput { score: Some(4), note: Some("good".into()), tag: Some("wrong look".into()), ..Default::default() };
        m.set_rating(&p, "T1", Some(input)).unwrap();
        m.set_rating(&p, "commit:abc1234", Some(RatingInput { skipped: true, ..Default::default() })).unwrap();
        let all = m.get_ratings(&p);
        assert_eq!((all["T1"].score, all["T1"].note.as_deref(), all["T1"].tag.as_deref()), (Some(4), Some("good"), Some("wrong look")));
        assert!(all["T1"].at > 0 && all["commit:abc1234"].skipped);
        assert!(tmp.path().join("home/ratings/demo.json").exists());
        assert!(!tmp.path().join("home/ratings/demo.json.tmp").exists());
        assert!(m.set_rating(&p, "T1", Some(RatingInput { score: Some(9), ..Default::default() })).is_err());
        assert!(m.set_rating(&p, "T1", Some(RatingInput { score: Some(3), tag: Some("meh".into()), ..Default::default() })).is_err());
        assert_eq!(m.get_ratings(&p)["T1"].score, Some(4));
        m.set_rating(&p, "T1", None).unwrap();
        assert!(!m.get_ratings(&p).contains_key("T1"));
        assert!(m.get_ratings(&p).contains_key("commit:abc1234"));
    }

    #[test]
    fn the_run_reads_the_items_stored_setting() {
        let tmp = tempfile::tempdir().unwrap();
        let m = Manager::new(tmp.path().join("home"), String::new(), Box::new(|| {}));
        let p = tmp.path().join("projects/demo").to_string_lossy().to_string();
        m.set_card_model(&p, "T1", Some("opus".into()), Some("high".into())).unwrap();
        assert!(m.settings_for(&p, "T1").agent_cmd.contains("--model opus --effort high"));
        assert!(m.settings_for(&p, "T2").agent_cmd.contains("--model sonnet --effort medium"));
        // The project default fills what an item does not set itself.
        m.set_card_model(&p, PROJECT_KEY, Some("haiku".into()), Some("low".into())).unwrap();
        assert!(m.settings_for(&p, "T2").agent_cmd.contains("--model haiku --effort low"));
        assert!(m.settings_for(&p, "T1").agent_cmd.contains("--model opus --effort high"));
        m.set_card_model(&p, "T3", Some("opus".into()), None).unwrap();
        assert!(m.settings_for(&p, "T3").agent_cmd.contains("--model opus --effort low"));
        // A stand-in agent runs as written, with nothing appended.
        m.set_config(Config { agent_cmd: "true".into(), ..Config::default() });
        assert_eq!(m.settings_for(&p, "T1").agent_cmd, "true");
    }

    #[test]
    fn suggest_refuses_a_stand_in_agent() {
        let tmp = tempfile::tempdir().unwrap();
        let m = Manager::new(tmp.path().to_path_buf(), String::new(), Box::new(|| {}));
        m.set_config(Config { agent_cmd: "true".into(), ..Config::default() });
        assert!(m.suggest_models(".", "x").unwrap_err().contains("stand-in"));
        assert!(serde_json::from_str::<serde_json::Value>(SUGGEST_SCHEMA).is_ok());
    }

    #[test]
    fn rate_events_fold_into_usage() {
        let mut u = Usage::default();
        let v = serde_json::json!({"type":"rate_limit_event","rate_limit_info":{"status":"allowed","rateLimitType":"five_hour","utilization":0.42,"resetsAt":2000}});
        apply_rate_event(&mut u, &v, 1000);
        assert_eq!(u.five_hour, Window { pct: Some(42.0), resets_at: Some(2000) });
        assert_eq!(u.as_of, Some(1000));
        assert_eq!(u.warning_until, None);
        let r = serde_json::json!({"type":"rate_limit_event","rate_limit_info":{"status":"rejected","rateLimitType":"five_hour","resetsAt":3000}});
        apply_rate_event(&mut u, &r, 1100);
        assert_eq!(u.warning_until, Some(3000));
    }

    /// A real event from CLI 2.1.318 (the R1 spike, 2026-12-03).
    #[test]
    fn real_event_reads_both_windows_and_does_not_hold_on_the_75_percent_warning() {
        let line = r#"{"type":"rate_limit_event","rate_limit_info":{"status":"allowed_warning","resetsAt":1796522400,"rateLimitType":"seven_day","utilization":0.76,"overageStatus":"rejected","overageDisabledReason":"org_level_disabled","isUsingOverage":false,"surpassedThreshold":0.75,"unifiedWindows":{"five_hour":{"utilization":0.29,"resetsAt":1796314200,"status":"allowed"},"seven_day":{"utilization":0.76,"resetsAt":1796522400,"status":"allowed_warning","surpassedThreshold":0.75}},"overageEnabled":false}}"#;
        let mut u = Usage::default();
        apply_rate_event(&mut u, &serde_json::from_str(line).unwrap(), 1796300000);
        assert_eq!(u.five_hour, Window { pct: Some(29.0), resets_at: Some(1796314200) });
        assert_eq!(u.seven_day, Window { pct: Some(76.0), resets_at: Some(1796522400) });
        assert_eq!(u.warning_until, None);
        assert!(hold_reason(&u, &Config::default(), 1796300000).is_none());
    }

    #[test]
    fn parses_the_usage_command() {
        let text = "You are currently using your subscription\n\nCurrent session: 30% used · resets Dec 3 at 6:10pm (Asia/Jerusalem)\nCurrent week (all models): 76% used · resets Dec 6 at 4am\nCurrent week (Fable): 70% used · resets Dec 6\n";
        assert_eq!(parse_usage_text(text), (Some(30.0), Some(76.0)));
        assert_eq!(parse_usage_text("nothing"), (None, None));
    }

    #[test]
    fn hold_policy() {
        let c = Config::default();
        let mut u = Usage::default();
        assert!(hold_reason(&u, &c, 100).is_none(), "unknown numbers do not hold");
        u.five_hour = Window { pct: Some(86.0), resets_at: Some(500) };
        assert_eq!(hold_reason(&u, &c, 100).unwrap().1, Some(500));
        assert!(hold_reason(&u, &c, 600).is_none(), "a window past its reset is stale");
        u.five_hour.pct = Some(50.0);
        u.seven_day = Window { pct: Some(91.0), resets_at: None };
        assert!(hold_reason(&u, &c, 100).unwrap().0.contains("weekly"));
        u.seven_day.pct = Some(10.0);
        u.warning_until = Some(300);
        assert!(hold_reason(&u, &c, 100).is_some());
        assert!(hold_reason(&u, &c, 400).is_none());
    }

    #[test]
    fn reads_the_statusline_tap() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("tap.json");
        fs::write(&p, r#"{"rate_limits":{"five_hour":{"used_percentage":12.5,"resets_at":111},"seven_day":{"used_percentage":40}}}"#).unwrap();
        let u = read_statusline_usage(&p).unwrap();
        assert_eq!(u.five_hour, Window { pct: Some(12.5), resets_at: Some(111) });
        assert_eq!(u.seven_day.pct, Some(40.0));
        assert_eq!(u.source.as_deref(), Some("status line"));
    }

    fn sh(dir: &Path, cmd: &str) {
        assert!(Command::new("/bin/sh").args(["-c", cmd]).current_dir(dir).status().unwrap().success(), "{cmd}");
    }

    /// A whole project loop with a fake agent: two items land, then Open is empty.
    #[test]
    fn the_loop_works_through_open_then_stops() {
        let tmp = tempfile::tempdir().unwrap();
        let project = tmp.path().join("projects/demo");
        fs::create_dir_all(&project).unwrap();
        sh(&project, "git init -q -b main && git config user.name T && git config user.email t@e");
        fs::write(project.join("AGENTS.md"), "Verify: `true`\n").unwrap();
        fs::write(project.join("changelog.md"), "# Changelog\n").unwrap();
        fs::write(project.join("backlog.md"), "## Open items\n- **T1** `feat` one\n- **T2** `feat` two\n- **T3** `feat` ask\n\n## Parked\n").unwrap();
        sh(&project, "git add -A && git commit -qm init");
        let home = tmp.path().join("home");
        let m = Manager::new(home.clone(), std::env::var("PATH").unwrap(), Box::new(|| {}));
        // The fake agent asks a question on T3, else writes a file named after the item.
        let agent = r#"p=$(cat); id=$(printf '%s' "$p" | sed -n 's/^Backlog item \([A-Z0-9]*\).*/\1/p' | head -1);
if [ "$id" = T3 ]; then printf '%s\n' '{"type":"result","subtype":"success","is_error":false,"structured_output":{"status":"needs_input","summary":"","question":"Red or blue?"}}';
else echo "$id" > "$id.txt"; printf '%s\n' "{\"type\":\"result\",\"subtype\":\"success\",\"is_error\":false,\"structured_output\":{\"status\":\"done\",\"summary\":\"Did $id.\",\"question\":\"\"}}"; fi"#;
        m.set_config(Config { agent_cmd: agent.into(), ..Config::default() });
        let p = project.to_string_lossy().to_string();
        m.start(&p).unwrap();
        for _ in 0..300 {
            if !m.is_running(&p) {
                break;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        let state = m.snapshot(&[p.clone()]).projects.into_iter().next().unwrap();
        assert_eq!(state.mode, Mode::Stopped);
        let report = state.report.clone().unwrap();
        assert!(state.message.as_deref().unwrap().starts_with("Run ended: 2 landed, 1 with a question, Inbox 0"), "{:?}", state.message);
        assert!(report.starts_with("Run report for demo\nLanded:\n  T1 one\n  T2 two\nQuestions for Amit:\n  T3: Red or blue?\nInbox: 0\n"), "{report}");
        assert!(report.ends_with("What should I do differently next time?"), "{report}");
        assert!(project.join("T1.txt").exists() && project.join("T2.txt").exists());
        let backlog = fs::read_to_string(project.join("backlog.md")).unwrap();
        assert!(backlog.contains("- **T3** `feat` ask\n  Question: Red or blue?\n"), "the question stays on the item in Open items: {backlog}");
        assert!(!backlog.contains("## Needs input"), "{backlog}");

        // The run log: a start event, then one run line per item.
        let log = runlog::read(&home);
        assert!(log.iter().any(|e| matches!(e, runlog::Entry::Event(ev) if ev.event == "start" && ev.project == "demo")), "{log:?}");
        assert!(log.iter().any(|e| matches!(e, runlog::Entry::Event(ev) if ev.event == "run_report" && ev.detail.as_deref() == Some(report.as_str()))), "the report is in the run log");
        let runs: Vec<&runlog::RunRecord> = log.iter().filter_map(|e| if let runlog::Entry::Run(r) = e { Some(r) } else { None }).collect();
        let seen: Vec<(&str, &str, &str)> = runs.iter().map(|r| (r.item.as_str(), r.outcome.as_str(), r.reason.as_str())).collect();
        assert_eq!(seen, [("T1", "done", "done"), ("T2", "done", "done"), ("T3", "needs_input", "agent_asked")]);
        assert!(runs.iter().all(|r| r.item_type.as_deref() == Some("feat")), "{runs:?}");
        assert!(runs.iter().all(|r| r.project == "demo" && r.model == DEFAULT_MODEL && r.effort == DEFAULT_EFFORT && r.attempt == 1));

        // The question is logged once, as an open ask.
        let open = asks::open_asks(&asks::read(&home), "demo");
        assert_eq!(open.len(), 1, "{open:?}");
        assert_eq!((open[0].item.as_str(), open[0].cause.as_str(), open[0].question.as_str()), ("T3", "agent_question", "Red or blue?"));
        m.reconcile(&p);
        assert_eq!(asks::read(&home).len(), 1, "a card still waiting is left alone");

        // Answering writes the answer under the question; the item keeps its place and the next run builds it.
        m.answer(&p, "T3", "Blue").unwrap();
        let lines = asks::read(&home);
        assert_eq!(lines.len(), 2, "{lines:?}");
        let asks::AskLine::Resolved(r) = &lines[1] else { panic!("{lines:?}") };
        assert_eq!((r.item.as_str(), r.how.as_str(), r.answer.as_str(), r.ask_at), ("T3", "answered_in_app", "Blue", Some(open[0].at)));
        assert!(r.wait_secs.is_some_and(|w| w >= 0), "{r:?}");
        m.reconcile(&p);
        assert_eq!(asks::read(&home).len(), 2, "an in-app answer is not also a hand edit");
        let backlog = fs::read_to_string(project.join("backlog.md")).unwrap();
        assert!(backlog.contains("- **T3** `feat` ask\n  Question: Red or blue?\n  Answer: Blue\n"), "{backlog}");
        assert_eq!(bookkeeping::first_open_item(&backlog, &[]).unwrap().id, "T3");

        // State survives a restart; recovery leaves it stopped.
        assert!(state_file(&home, &p).exists());
    }

    #[test]
    fn a_hand_edit_resolves_the_ask_once() {
        let tmp = tempfile::tempdir().unwrap();
        let project = tmp.path().join("projects/demo");
        fs::create_dir_all(&project).unwrap();
        sh(&project, "git init -q -b main && git config user.name T && git config user.email t@e");
        let waiting = "## Open items\n- **T3** `feat` ask\n  Question: Red or blue?\n\n## Parked\n";
        fs::write(project.join("backlog.md"), waiting).unwrap();
        sh(&project, "git add -A && git commit -qm init");
        let home = tmp.path().join("home");
        let m = Manager::new(home.clone(), String::new(), Box::new(|| {}));
        let p = project.to_string_lossy().to_string();
        let ask = asks::Ask { v: 1, project: "demo".into(), at: 1, item: "T3".into(), cause: "agent_question".into(), question: "Red or blue?".into(), ..Default::default() };
        asks::append(&home, &asks::AskLine::Ask(ask));
        m.reconcile(&p);
        assert_eq!(asks::read(&home).len(), 1, "still waiting");

        // Amit writes an answer on the item, not yet committed.
        let edited = "## Open items\n- **T3** `feat` ask\n  Question: Red or blue?\n  Answer: Green\n\n## Parked\n";
        fs::write(project.join("backlog.md"), edited).unwrap();
        m.reconcile(&p);
        let lines = asks::read(&home);
        assert_eq!(lines.len(), 2, "{lines:?}");
        let asks::AskLine::Resolved(r) = &lines[1] else { panic!("{lines:?}") };
        assert_eq!((r.project.as_str(), r.item.as_str(), r.how.as_str(), r.answer.as_str()), ("demo", "T3", "answered_by_hand", "Green"));
        assert_eq!(r.ask_at, Some(1));
        m.reconcile(&p);
        assert_eq!(asks::read(&home).len(), 2);
    }

    #[test]
    fn start_needs_a_verify_line() {
        let tmp = tempfile::tempdir().unwrap();
        let project = tmp.path().join("p");
        fs::create_dir_all(&project).unwrap();
        sh(&project, "git init -q -b main && git config user.name T && git config user.email t@e && echo x > AGENTS.md && git add -A && git commit -qm i");
        let m = Manager::new(tmp.path().join("home"), std::env::var("PATH").unwrap(), Box::new(|| {}));
        assert!(m.start(&project.to_string_lossy()).unwrap_err().contains("Verify"));
    }

    #[test]
    fn recovery_comes_back_paused_with_an_offer() {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path().join("home");
        let p = tmp.path().join("p").to_string_lossy().to_string();
        write_json(&state_file(&home, &p), &ProjectState { mode: Mode::Running, path: p.clone(), ..Default::default() });
        let m = Manager::new(home, String::new(), Box::new(|| {}));
        m.recover(&[p.clone()]);
        let s = m.snapshot(&[p]).projects.into_iter().next().unwrap();
        assert_eq!(s.mode, Mode::Stopped);
        assert!(s.resume_offer);
    }

    #[test]
    fn recovery_logs_a_crash_for_each_item_in_flight() {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path().join("home");
        let p = tmp.path().join("p").to_string_lossy().to_string();
        let mut state = ProjectState { mode: Mode::Running, path: p.clone(), ..Default::default() };
        state.set_running(vec![Current { item_id: "T1".into(), ..Default::default() }]);
        write_json(&state_file(&home, &p), &state);
        let m = Manager::new(home.clone(), String::new(), Box::new(|| {}));
        m.recover(&[p]);
        let log = runlog::read(&home);
        assert_eq!(log.len(), 1, "{log:?}");
        let runlog::Entry::Event(e) = &log[0] else { panic!("{log:?}") };
        assert_eq!((e.event.as_str(), e.item.as_deref(), e.project.as_str()), ("crash_recovery", Some("T1"), "p"));
    }

    #[test]
    fn running_is_stored_and_max_items_is_clamped_and_old_files_load() {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path().join("home");
        let p = tmp.path().join("p").to_string_lossy().to_string();
        // An old file: only `current`, no `running`, no `maxItems`.
        fs::create_dir_all(home.join("projects")).unwrap();
        fs::write(
            state_file(&home, &p),
            r#"{"schemaVersion":1,"mode":"running","current":{"itemId":"X","phase":"agent","detail":"","attempt":1,"startedAt":1}}"#,
        )
        .unwrap();
        let m = Manager::new(home.clone(), String::new(), Box::new(|| {}));
        let s = m.snapshot(&[p.clone()]).projects.into_iter().next().unwrap();
        assert_eq!(s.max_items, 1);
        assert_eq!(s.running.len(), 1, "the old current becomes the list");
        assert_eq!(s.running[0].item_id, "X");
        m.update(&p, |s| s.set_running(vec![Current { item_id: "T1".into(), ..Default::default() }, Current { item_id: "T2".into(), ..Default::default() }]));
        let s = m.snapshot(&[p.clone()]).projects.into_iter().next().unwrap();
        assert_eq!(s.current.as_ref().unwrap().item_id, "T1", "current is the first running item");
        let v = serde_json::to_value(&s).unwrap();
        assert_eq!(v["running"][1]["itemId"], "T2");
        assert_eq!(v["current"]["itemId"], "T1");
        assert_eq!(v["maxItems"], 1);
        m.update(&p, |s| s.max_items = 2);
        let m2 = Manager::new(home, String::new(), Box::new(|| {}));
        let s = m2.snapshot(&[p]).projects.into_iter().next().unwrap();
        assert_eq!(s.max_items, 2);
        assert_eq!(s.running.len(), 2, "the list is stored, for recovery");
    }

    #[test]
    fn updated_stamps_merge_replace_and_drop() {
        let tmp = tempfile::tempdir().unwrap();
        let p = tmp.path().join("demo").to_string_lossy().to_string();
        let n = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let n2 = n.clone();
        let m = Manager::new(tmp.path().join("home"), String::new(), Box::new(move || {
            n2.fetch_add(1, Ordering::SeqCst);
        }));
        assert!(m.card_updated(&p).is_empty());
        let st = |sig: &str, at| Stamp { sig: sig.into(), at };
        m.record_updated(&p, HashMap::from([("T1".into(), st("a", 1)), ("T2".into(), st("b", 2))]), &[]);
        m.record_updated(&p, HashMap::from([("T1".into(), st("t2", 5))]), &["T2".to_string(), "none".to_string()]);
        let all = m.card_updated(&p);
        assert_eq!(all.len(), 1);
        assert_eq!(all["T1"], st("t2", 5));
        assert!(tmp.path().join("home/updated/demo.json").exists());
        assert!(!tmp.path().join("home/updated/demo.json.tmp").exists());
        assert_eq!(n.load(Ordering::SeqCst), 2);
    }

    // ---------- several items at once ----------

    /// A project on main with `items` in Open and this Verify line, and an
    /// empty folder for the stand-in agent's marks (outside the repo).
    fn demo(tmp: &Path, name: &str, items: &[&str], verify: &str) -> (PathBuf, PathBuf) {
        let project = tmp.join("projects").join(name);
        let marks = tmp.join(format!("marks-{name}"));
        fs::create_dir_all(&project).unwrap();
        fs::create_dir_all(&marks).unwrap();
        sh(&project, "git init -q -b main && git config user.name T && git config user.email t@e");
        fs::write(project.join("AGENTS.md"), format!("Verify: `{verify}`\n")).unwrap();
        let open: String = items.iter().map(|id| format!("- **{id}** `feat` item {id}\n")).collect();
        fs::write(project.join("backlog.md"), format!("## Open items\n{open}\n## Parked\n")).unwrap();
        fs::write(project.join("changelog.md"), "# Changelog\n").unwrap();
        sh(&project, "git add -A && git commit -qm init");
        (project, marks)
    }

    const SAY_DONE: &str = r#"printf '%s\n' "{\"type\":\"result\",\"subtype\":\"success\",\"is_error\":false,\"structured_output\":{\"status\":\"done\",\"summary\":\"Did $id.\",\"question\":\"\"}}""#;

    /// A stand-in agent. It marks itself in flight with an atomic `mkdir` (a
    /// second copy of the same item at once leaves `twice-<id>`), logs start
    /// and end, runs `wait`, writes `<id>.txt` and says done.
    fn stand_in(marks: &Path, wait: &str) -> String {
        format!(
            "p=$(cat); id=$(printf '%s' \"$p\" | sed -n 's/^Backlog item \\([A-Z0-9]*\\).*/\\1/p' | head -1); M='{m}'\n\
             mkdir \"$M/in-$id\" || touch \"$M/twice-$id\"; echo \"start $id\" >> \"$M/log\"; touch \"$M/started-$id\"\n\
             {wait}\n\
             echo \"$id\" > \"$id.txt\"; echo \"end $id\" >> \"$M/log\"; rmdir \"$M/in-$id\"\n\
             {done}",
            m = marks.display(),
            done = SAY_DONE
        )
    }

    /// Agent code that waits until the shell test `cond` holds (at most 20 s);
    /// if it never does, it leaves `alone-<id>`.
    fn until(cond: &str) -> String {
        format!("i=0; until {cond} || [ $i -ge 400 ]; do sleep 0.05; i=$((i+1)); done; {cond} || touch \"$M/alone-$id\"")
    }

    /// Start the project and wait until its loop has ended.
    fn run_to_end(m: &Arc<Manager>, p: &str) -> ProjectState {
        m.start(p).unwrap();
        wait_for(|| !m.is_running(p));
        m.snapshot(&[p.to_string()]).projects.into_iter().find(|s| s.path == p).unwrap()
    }

    fn wait_for(mut done: impl FnMut() -> bool) {
        let deadline = std::time::Instant::now() + Duration::from_secs(60);
        while !done() {
            assert!(std::time::Instant::now() < deadline, "timed out");
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    fn manager(tmp: &Path, agent: String, max_items: usize, p: &str) -> Arc<Manager> {
        let m = Manager::new(tmp.join("home"), std::env::var("PATH").unwrap(), Box::new(|| {}));
        m.set_config(Config { agent_cmd: agent, ..Config::default() });
        m.update(p, |s| s.max_items = max_items);
        m
    }

    fn log_lines(marks: &Path) -> Vec<String> {
        fs::read_to_string(marks.join("log")).unwrap_or_default().lines().map(String::from).collect()
    }

    /// No item ran twice at once and no agent waited in vain.
    fn assert_clean_marks(marks: &Path) {
        for e in fs::read_dir(marks).unwrap() {
            let name = e.unwrap().file_name().to_string_lossy().to_string();
            assert!(!name.starts_with("twice-") && !name.starts_with("alone-") && !name.starts_with("in-"), "{name}");
        }
    }

    /// R8: one item at a time with real Claude sessions (Haiku, low effort) on
    /// a throwaway project. Run by hand; it spends usage:
    /// `cargo test --manifest-path src-tauri/Cargo.toml real_sessions -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn real_sessions_one_item_at_a_time() {
        let tmp = tempfile::tempdir().unwrap();
        let project = tmp.path().join("projects/real");
        fs::create_dir_all(&project).unwrap();
        sh(&project, "git init -q -b main && git config user.name T && git config user.email t@e");
        fs::write(project.join("AGENTS.md"), "Verify: `true`\n\nA test project. Do only what the item says.\n").unwrap();
        let item = |id: &str| format!("- **{id}** `chore` Write {id}.txt\n  Create the file `{id}.txt` containing the single line `{id}`. Change nothing else.\n");
        let all = ["T1", "T2", "T3", "T4"];
        let open: String = all.iter().map(|id| item(id)).collect();
        fs::write(project.join("backlog.md"), format!("## Open items\n{open}\n## Parked\n")).unwrap();
        fs::write(project.join("changelog.md"), "# Changelog\n\n## Unreleased\n").unwrap();
        sh(&project, "git add -A && git commit -qm init");
        let p = project.to_string_lossy().to_string();
        let m = Manager::new(tmp.path().join("home"), std::env::var("PATH").unwrap(), Box::new(|| {}));
        m.set_card_model(&p, PROJECT_KEY, Some("haiku".into()), Some("low".into())).unwrap();
        let state = |m: &Arc<Manager>| m.snapshot(&[p.clone()]).projects.into_iter().find(|s| s.path == p).unwrap();
        let ids = |s: &ProjectState| s.running.iter().map(|c| c.item_id.clone()).collect::<Vec<_>>();
        let landed = |id: &str| runner::landed(&project, id);
        let wait = |what: &str, secs: u64, mut done: Box<dyn FnMut() -> bool + '_>| {
            let deadline = std::time::Instant::now() + Duration::from_secs(secs);
            while !done() {
                if std::time::Instant::now() > deadline {
                    let s = state(&m);
                    eprintln!("state: {}", serde_json::to_string_pretty(&s).unwrap());
                    eprintln!("main: {}", runner::git_run(&project, &["log", "--oneline", "-8", "main"]).unwrap_or_default());
                    eprintln!("status: {}", runner::git_run(&project, &["status", "--short"]).unwrap_or_default());
                    panic!("timed out waiting for {what}");
                }
                std::thread::sleep(Duration::from_millis(250));
            }
            eprintln!("ok: {what}");
        };

        // 1. T1 alone is in flight, then Stop now.
        m.start(&p).unwrap();
        wait("T1 in flight", 120, Box::new(|| state(&m).running.len() == 1));
        assert_eq!(ids(&state(&m)), ["T1"]);
        wait("the agent working", 180, Box::new(|| state(&m).running.iter().any(|c| c.phase == "agent")));
        std::thread::sleep(Duration::from_secs(3));
        assert_eq!(state(&m).running.len(), 1, "never a second item");
        m.stop_now(&p);
        wait("Stop now ends the run", 60, Box::new(|| !m.is_running(&p)));
        let s = state(&m);
        assert_eq!(s.mode, Mode::Stopped);
        assert!(s.running.is_empty() && s.current.is_none(), "{:?}", s.running);
        assert!(!landed("T1"), "nothing landed");
        assert_eq!(s.attempts.get("T1").copied().unwrap_or(0), 0, "Stop is not an attempt: {:?}", s.attempts);
        let strays = Command::new("pgrep").args(["-f", &runner::worktree_root(&project).to_string_lossy()]).output().unwrap();
        assert!(String::from_utf8_lossy(&strays.stdout).trim().is_empty(), "no agent left running");

        // 2. A usage hold while T1 runs: it finishes, nothing new starts.
        m.start(&p).unwrap();
        wait("T1 in flight again", 120, Box::new(|| state(&m).running.len() == 1));
        assert_eq!(ids(&state(&m)), ["T1"], "the stopped item runs first");
        let before = Config { ..m.config.lock().unwrap().clone() };
        m.set_config(Config { five_hour_hold: 0.0, weekly_hold: 0.0, ..before.clone() });
        wait("T1 lands", 600, Box::new(|| landed("T1")));
        wait("the hold shows", 60, Box::new(|| state(&m).mode == Mode::WaitingLimit));
        let s = state(&m);
        assert!(s.running.is_empty(), "T2 did not start: {:?}", s.running);
        assert!(s.message.as_deref().unwrap_or("").starts_with("Holding"), "{:?}", s.message);
        m.pause(&p);
        wait("pause ends the hold", 30, Box::new(|| !m.is_running(&p)));
        m.set_config(before);

        // 3. A folder with an uncommitted file is not run; once it is clean, the rest land in order.
        fs::write(project.join("notes.txt"), "mine\n").unwrap();
        m.start(&p).unwrap();
        wait("the run refuses", 60, Box::new(|| !m.is_running(&p)));
        let s = state(&m);
        assert_eq!(s.message.as_deref(), Some("uncommitted files: notes.txt"));
        assert!(s.running.is_empty() && !landed("T2"));
        fs::remove_file(project.join("notes.txt")).unwrap();
        m.start(&p).unwrap();
        wait("the rest land", 900, Box::new(|| !m.is_running(&p)));
        let s = state(&m);
        assert_eq!(s.mode, Mode::Stopped, "{:?}", s.message);
        for id in all {
            assert!(landed(id), "{id} landed");
            assert_eq!(fs::read_to_string(project.join(format!("{id}.txt"))).unwrap_or_default().trim(), id);
        }
        eprintln!("R8: all cases behaved");
    }

    /// While an item runs the loop looks at nothing; a card committed to the
    /// board meanwhile is taken next, once the item has landed.
    #[test]
    fn a_running_item_blocks_looking_and_a_backlog_commit_is_picked_up_next() {
        let tmp = tempfile::tempdir().unwrap();
        let (project, marks) = demo(tmp.path(), "demo", &["T1"], "true");
        let p = project.to_string_lossy().to_string();
        let m = manager(tmp.path(), stand_in(&marks, &until(r#"[ -e "$M/go" ]"#)), 2, &p);
        m.start(&p).unwrap();
        wait_for(|| marks.join("started-T1").exists());
        std::thread::sleep(Duration::from_millis(300));
        let picks = m.picks.load(Ordering::SeqCst);
        std::thread::sleep(LOOK_AGAIN * 2);
        assert_eq!(m.picks.load(Ordering::SeqCst), picks, "no looking while an item runs");
        runner::backlog_action(&project, |backlog, _, _| {
            Ok(runner::FileEdit {
                backlog: backlog.replace("## Parked", "- **T2** `feat` item T2\n\n## Parked"),
                changelog: None,
                concept: None,
                message: "Backlog: open T2".into(),
            })
        })
        .unwrap();
        assert!(!marks.join("started-T2").exists(), "one item at a time");
        fs::write(marks.join("go"), "").unwrap();
        wait_for(|| !m.is_running(&p));
        assert_clean_marks(&marks);
        assert_eq!(log_lines(&marks), ["start T1", "end T1", "start T2", "end T2"]);
        for id in ["T1", "T2"] {
            assert!(runner::landed(&project, id), "{id} landed");
        }
    }
    /// A stored limit above one changes nothing: a project builds one item at a time.
    #[test]
    fn a_stored_limit_of_two_still_runs_one_item_at_a_time() {
        let tmp = tempfile::tempdir().unwrap();
        let (project, marks) = demo(tmp.path(), "demo", &["T1", "T2", "T3"], "true");
        let p = project.to_string_lossy().to_string();
        let m = manager(tmp.path(), stand_in(&marks, "sleep 0.2"), 2, &p);
        let s = run_to_end(&m, &p);
        assert_eq!(s.mode, Mode::Stopped);
        assert!(s.message.as_deref().unwrap().starts_with("Run ended: 3 landed"), "{:?}", s.message);
        assert!(s.running.is_empty() && s.current.is_none());
        assert_clean_marks(&marks);
        assert_eq!(log_lines(&marks), ["start T1", "end T1", "start T2", "end T2", "start T3", "end T3"]);
        for id in ["T1", "T2", "T3"] {
            assert!(project.join(format!("{id}.txt")).exists(), "{id} landed");
            assert!(runner::landed(&project, id));
        }
        assert!(bookkeeping::first_open_item(&runner::main_backlog(&project).unwrap(), &[]).is_none());
    }
    #[test]
    fn each_verify_sits_on_the_last_landing() {
        let tmp = tempfile::tempdir().unwrap();
        let m_dir = tmp.path().join("marks-demo");
        // Verify holds an atomic mkdir lock: two verifies at once would fail one item.
        let verify = format!("mkdir '{0}/tail' || exit 7; git rev-parse HEAD >> '{0}/verified'; sleep 0.2; rmdir '{0}/tail'", m_dir.display());
        let (project, marks) = demo(tmp.path(), "demo", &["T1", "T2", "T3"], &verify);
        let p = project.to_string_lossy().to_string();
        let m = manager(tmp.path(), stand_in(&marks, "true"), 2, &p);
        let s = run_to_end(&m, &p);
        assert_eq!(s.mode, Mode::Stopped);
        assert!(s.message.as_deref().unwrap().starts_with("Run ended: 3 landed"), "{:?}", s.message);
        assert_clean_marks(&marks);
        let verified: Vec<String> = fs::read_to_string(marks.join("verified")).unwrap().lines().map(String::from).collect();
        assert_eq!(verified.len(), 3, "one verify per item, no round lost to main moving: {verified:?}");
        let git = |args: &[&str]| runner::git_run(&project, args).unwrap();
        assert_eq!(git(&["rev-list", "--merges", "main"]), "", "history is linear");
        // Each verify ran on top of the one before it landed, and what was verified is what landed.
        for pair in verified.windows(2) {
            assert!(runner::git_run(&project, &["merge-base", "--is-ancestor", &pair[0], &pair[1]]).is_ok(), "{pair:?}");
        }
        let landed_tips = git(&["log", "main", "--format=%H", "--grep", "^T[0-9]* feat: "]);
        let mut landed_tips: Vec<&str> = landed_tips.lines().collect();
        landed_tips.reverse();
        assert_eq!(landed_tips, verified, "each landing is exactly the commit that was verified");
    }
    #[test]
    fn max_items_one_keeps_one_at_a_time_in_file_order() {
        let tmp = tempfile::tempdir().unwrap();
        let (project, marks) = demo(tmp.path(), "demo", &["T1", "T2", "T3"], "true");
        let p = project.to_string_lossy().to_string();
        let m = manager(tmp.path(), stand_in(&marks, "true"), 1, &p);
        let s = run_to_end(&m, &p);
        assert_eq!(s.mode, Mode::Stopped);
        assert!(s.message.as_deref().unwrap().starts_with("Run ended: 3 landed"), "{:?}", s.message);
        assert_clean_marks(&marks);
        assert_eq!(log_lines(&marks), ["start T1", "end T1", "start T2", "end T2", "start T3", "end T3"]);
        let changelog = fs::read_to_string(project.join("changelog.md")).unwrap();
        let at = |id: &str| changelog.find(&format!("**{id}**")).unwrap();
        assert!(at("T3") < at("T2") && at("T2") < at("T1"), "landed in file order, newest first: {changelog}");
    }

    #[test]
    fn pause_finishes_the_item_in_flight_and_starts_no_next() {
        let tmp = tempfile::tempdir().unwrap();
        let (project, marks) = demo(tmp.path(), "demo", &["T1", "T2", "T3"], "true");
        let p = project.to_string_lossy().to_string();
        let go = format!("[ -e '{}/go' ]", marks.display());
        let m = manager(tmp.path(), stand_in(&marks, &until(&go)), 2, &p);
        m.start(&p).unwrap();
        wait_for(|| m.snapshot(&[p.clone()]).projects[0].running.len() == 1);
        m.pause(&p);
        assert_eq!(m.mode_of(&p), Mode::Pausing);
        fs::write(marks.join("go"), "").unwrap();
        wait_for(|| !m.is_running(&p));
        let s = m.snapshot(&[p.clone()]).projects.into_iter().next().unwrap();
        assert_eq!(s.mode, Mode::Stopped);
        assert!(s.running.is_empty());
        assert_clean_marks(&marks);
        assert!(project.join("T1.txt").exists(), "the item in flight finished");
        assert!(!marks.join("started-T2").exists(), "no next one started");
        assert_eq!(bookkeeping::first_open_item(&runner::main_backlog(&project).unwrap(), &[]).unwrap().id, "T2");
    }
    #[test]
    fn recovery_cleans_every_item_in_flight_and_offers_resume() {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path().join("home");
        let at = |id: &str| Current { item_id: id.into(), phase: "agent".into(), attempt: 1, ..Default::default() };
        // A crash with two items in flight, and an old-style file (only `current`) in a second project.
        let (two, _) = demo(tmp.path(), "two", &["T1", "T2", "T3"], "true");
        let (old, _) = demo(tmp.path(), "old", &["T11"], "true");
        for (project, ids) in [(&two, vec!["t1", "t2"]), (&old, vec!["t11"])] {
            let root = runner::worktree_root(project);
            for id in ids {
                sh(project, &format!("git worktree add -q -b item/{} '{}' main", id.to_uppercase(), root.join(id).display()));
                fs::write(root.join(id).join("wip.txt"), id).unwrap();
            }
        }
        let p_two = two.to_string_lossy().to_string();
        let mut crashed = ProjectState { mode: Mode::Running, path: p_two.clone(), attempts: HashMap::from([("T2".into(), 1)]), ..Default::default() };
        crashed.set_running(vec![at("T1"), at("T2")]);
        write_json(&state_file(&home, &p_two), &crashed);
        let p_old = old.to_string_lossy().to_string();
        fs::create_dir_all(home.join("projects")).unwrap();
        fs::write(state_file(&home, &p_old), r#"{"schemaVersion":1,"mode":"running","current":{"itemId":"T11","phase":"agent","detail":"","attempt":1,"startedAt":1}}"#).unwrap();

        let m = Manager::new(home, String::new(), Box::new(|| {}));
        m.recover(&[p_two.clone(), p_old.clone()]);
        for (project, id) in [(&two, "t1"), (&two, "t2"), (&old, "t11")] {
            assert!(!runner::worktree_root(project).join(id).exists(), "{id}: worktree removed");
            assert_eq!(runner::git_run(project, &["show", &format!("item/{}:wip.txt", id.to_uppercase())]).unwrap(), id, "{id}: work kept on its branch");
        }
        for s in m.snapshot(&[p_two, p_old]).projects {
            assert_eq!(s.mode, Mode::Stopped, "{}", s.path);
            assert!(s.resume_offer);
            assert!(s.running.is_empty() && s.current.is_none());
        }
    }

    #[test]
    fn a_retried_item_is_never_in_flight_twice() {
        let tmp = tempfile::tempdir().unwrap();
        let (project, marks) = demo(tmp.path(), "demo", &["T1", "T2"], "true");
        let p = project.to_string_lossy().to_string();
        // T1 crashes once (no verdict): it comes back once, after its first run ended, and
        // before T2 starts (one item at a time). T2's wait is then already over.
        let wait = format!(
            "if [ \"$id\" = T1 ] && [ ! -e \"$M/failed-T1\" ]; then touch \"$M/failed-T1\"; echo \"fail T1\" >> \"$M/log\"; rmdir \"$M/in-$id\"; exit 1; fi\n\
             if [ \"$id\" = T1 ]; then touch \"$M/retried-T1\"; fi\n\
             if [ \"$id\" = T2 ]; then {}; fi",
            until(r#"[ -e "$M/retried-T1" ]"#)
        );
        let m = manager(tmp.path(), stand_in(&marks, &wait), 3, &p);
        let s = run_to_end(&m, &p);
        assert_eq!(s.mode, Mode::Stopped);
        assert!(s.message.as_deref().unwrap().starts_with("Run ended: 2 landed"), "{:?}", s.message);
        assert!(s.attempts.is_empty(), "{:?}", s.attempts);
        assert_clean_marks(&marks);
        let log = log_lines(&marks);
        let starts: Vec<usize> = log.iter().enumerate().filter(|(_, l)| *l == "start T1").map(|(i, _)| i).collect();
        let fail = log.iter().position(|l| l == "fail T1").unwrap();
        assert_eq!(starts.len(), 2, "{log:?}");
        assert!(starts[0] < fail && fail < starts[1], "the retry starts after the first run ended: {log:?}");
        assert_eq!(log.iter().filter(|l| *l == "start T2").count(), 1, "{log:?}");
        assert!(project.join("T1.txt").exists() && project.join("T2.txt").exists());
    }

    /// The run takes T1 first, skips an item that waits for an answer, goes
    /// through the items above the first milestone, then the milestones in order.
    #[test]
    fn a_run_takes_t1_first_and_skips_waiting_items() {
        let tmp = tempfile::tempdir().unwrap();
        let (project, marks) = demo(tmp.path(), "demo", &["T9"], "true");
        let backlog = "## Open items\n- **T9** `feat` loose\n- **T8** `feat` waits\n  Question: blue or green?\n\n### M1 v1\nGoal: it works.\n- **T4** `feat` after\n- **T1** `chore` Set up the project\n- **T5** `feat` last\n\n## Parked\n";
        fs::write(project.join("backlog.md"), backlog).unwrap();
        sh(&project, "git commit -qam order");
        let p = project.to_string_lossy().to_string();
        let m = manager(tmp.path(), stand_in(&marks, "true"), 1, &p);
        let s = run_to_end(&m, &p);
        assert_eq!(s.mode, Mode::Stopped);
        assert_clean_marks(&marks);
        // T1 first although it sits below T9 and T4; T8 waits and is never built; then file order.
        assert_eq!(log_lines(&marks), ["start T1", "end T1", "start T9", "end T9", "start T4", "end T4", "start T5", "end T5"]);
        let left = runner::main_backlog(&project).unwrap();
        assert!(left.contains("**T8**") && left.contains("Question: blue or green?"), "{left}");
        assert!(s.report.unwrap().contains("Questions for Amit:\n  T8: blue or green?"), "the waiting item is in the report");
    }

    /// Nothing but T1 is taken until T1 has landed: with T1 waiting, nothing runs.
    #[test]
    fn nothing_runs_before_t1_has_landed() {
        let tmp = tempfile::tempdir().unwrap();
        let (project, marks) = demo(tmp.path(), "demo", &["T2"], "true");
        fs::write(project.join("backlog.md"), "## Open items\n- **T2** `feat` two\n- **T1** `chore` Set up\n  Question: which stack?\n\n## Parked\n").unwrap();
        sh(&project, "git commit -qam order");
        let p = project.to_string_lossy().to_string();
        let m = manager(tmp.path(), stand_in(&marks, "true"), 1, &p);
        let s = run_to_end(&m, &p);
        assert_eq!(s.mode, Mode::Stopped);
        assert_eq!(log_lines(&marks), Vec::<String>::new(), "no item was built");
    }

    /// A folder with uncommitted files is not run: the state says which, nothing is touched.
    #[test]
    fn a_dirty_project_is_not_run() {
        let tmp = tempfile::tempdir().unwrap();
        let (project, marks) = demo(tmp.path(), "demo", &["T1", "T2"], "true");
        fs::write(project.join("notes.txt"), "mine\n").unwrap();
        fs::write(project.join("AGENTS.md"), "Verify: `true`\nedited\n").unwrap();
        let p = project.to_string_lossy().to_string();
        let m = manager(tmp.path(), stand_in(&marks, "true"), 1, &p);
        let s = run_to_end(&m, &p);
        assert_eq!(s.mode, Mode::Stopped);
        assert_eq!(s.message.as_deref(), Some("uncommitted files: AGENTS.md, notes.txt"));
        assert_eq!(log_lines(&marks), Vec::<String>::new(), "no agent started");
        assert_eq!(fs::read_to_string(project.join("notes.txt")).unwrap(), "mine\n");
        assert_eq!(fs::read_to_string(project.join("AGENTS.md")).unwrap(), "Verify: `true`\nedited\n");
        assert_eq!(runner::git_run(&project, &["rev-list", "--count", "main"]).unwrap(), "1", "nothing committed");
        assert!(runner::main_backlog(&project).unwrap().contains("**T1**"));
    }
}
