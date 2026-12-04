//! Projects that run: Start / Pause, the serial loop per project, the state
//! file and launch recovery, usage and the hold policy, and the cap on
//! projects running at once (docs/runner-design.md, sections 4–7).

use crate::bookkeeping;
use crate::runner::{self, ItemRun, Outcome, Settings};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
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

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ProjectState {
    pub schema_version: u32,
    pub path: String,
    pub mode: Mode,
    pub current: Option<Current>,
    /// Item id → failed attempts so far (cleared when it lands or is asked about).
    pub attempts: HashMap<String, u32>,
    /// The item whose merged work waits on the user's folder.
    pub blocked_item: Option<String>,
    /// Last thing worth telling: an error, "Push failed: …".
    pub message: Option<String>,
    /// Was running when Baton last stopped; offer to resume.
    pub resume_offer: bool,
    pub wait_until: Option<i64>,
}

// ---------- the manager ----------

struct Live {
    state: ProjectState,
    pause: Arc<AtomicBool>,
    stop: Arc<AtomicBool>,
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
    notify: Box<dyn Fn() + Send + Sync>,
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

pub const TRIAGE_SCHEMA: &str = r#"{"type":"object","properties":{"type":{"type":"string","enum":["bug","ux","feat","ax","chore"]},"group":{"type":["string","null"]},"title":{"type":"string"},"body":{"type":"string"},"letter":{"type":"string"},"duplicateOf":{"type":["string","null"]},"model":{"type":"string","enum":["haiku","sonnet","opus","fable"]},"effort":{"type":"string","enum":["low","medium","high"]}},"required":["type","group","title","body","letter","duplicateOf","model","effort"]}"#;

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

fn models_file(home: &Path, project: &str) -> PathBuf {
    let name = Path::new(project).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    home.join("models").join(format!("{name}.json"))
}

/// The answer inside `claude -p --output-format json`: `structured_output`, else `result`.
pub fn parse_triage_output(stdout: &str) -> Result<String, String> {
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
            notify,
        })
    }

    pub fn home(&self) -> &Path {
        &self.home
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
            state.path = project.to_string();
            Live { state, pause: Arc::new(AtomicBool::new(false)), stop: Arc::new(AtomicBool::new(false)) }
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
        parse_triage_output(&String::from_utf8_lossy(&out.stdout))
    }

    /// One model call to turn a raw Inbox line into an item: no tools, JSON
    /// out. Returns the structured answer as a JSON string.
    pub fn triage(&self, dir: &str, prompt: &str) -> Result<String, String> {
        self.ask_haiku(dir, prompt, TRIAGE_SCHEMA, "triage")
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
            let state: ProjectState = read_json(&state_file(&self.home, p));
            let was_running = matches!(state.mode, Mode::Running | Mode::Pausing | Mode::WaitingLimit | Mode::WaitingSlot);
            if let Some(cur) = &state.current {
                let _ = runner::cleanup_after_crash(Path::new(p), &cur.item_id);
            }
            self.with_live(p, |l| {
                l.state.current = None;
                if was_running {
                    l.state.mode = Mode::Stopped;
                    l.state.resume_offer = true;
                }
                if l.state.mode == Mode::Blocked {
                    // Retried by the next Start.
                    l.state.mode = Mode::Stopped;
                }
            });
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
            l.state.resume_offer = false;
            false
        });
        (self.notify)();
        if already {
            return Ok(());
        }
        let me = self.clone();
        let project = project.to_string();
        std::thread::spawn(move || {
            me.keep_awake(true);
            let result = me.project_loop(&project);
            me.update(&project, |s| {
                s.current = None;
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

    /// Finish the current item, start nothing new.
    pub fn pause(&self, project: &str) {
        self.with_live(project, |l| {
            l.pause.store(true, Ordering::SeqCst);
            if l.state.mode == Mode::Running && l.state.current.is_some() {
                l.state.mode = Mode::Pausing;
            }
        });
        self.slots.1.notify_all();
        (self.notify)();
    }

    /// Stop now: the agent is interrupted, its work stays on the branch.
    pub fn stop_now(&self, project: &str) {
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

    fn project_loop(&self, project: &str) -> Result<(), String> {
        let path = PathBuf::from(project);
        let (pause, stop) = self.flags(project);
        // Something landed in this run: the app is rebuilt when Open empties.
        let mut landed = false;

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
                    landed = true;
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

        loop {
            if pause.load(Ordering::SeqCst) {
                return Ok(());
            }
            // Hold near the usage limit: start nothing new.
            let hold = {
                self.refresh_statusline_usage();
                let u = self.usage.lock().unwrap().clone();
                hold_reason(&u, &self.config.lock().unwrap(), now())
            };
            if let Some((why, until)) = hold {
                let until = until.unwrap_or(now() + 15 * 60) + 120;
                self.update(project, |s| {
                    s.mode = Mode::WaitingLimit;
                    s.wait_until = Some(until);
                    s.message = Some(format!("Holding: {why}"));
                });
                self.wait(until, &pause);
                self.update(project, |s| {
                    s.wait_until = None;
                    s.message = None;
                    if s.mode == Mode::WaitingLimit {
                        s.mode = Mode::Running;
                    }
                });
                continue;
            }

            // The top item of Open on main, after committing board edits.
            runner::commit_backlog(&path).map_err(|e| format!("Could not commit backlog.md: {e}"))?;
            let backlog = runner::main_backlog(&path)?;
            let Some(item) = bookkeeping::first_open_item(&backlog) else {
                self.update(project, |s| s.message = None);
                if landed {
                    self.ship_app(project, &stop);
                }
                return Ok(());
            };

            if !self.take_slot(project, &pause) {
                return Ok(());
            }
            let attempt = self.with_live(project, |l| *l.state.attempts.get(&item.id).unwrap_or(&0)) + 1;
            self.update(project, |s| {
                s.current = Some(Current { item_id: item.id.clone(), phase: "start".into(), detail: String::new(), attempt, started_at: now() });
            });
            let settings = self.settings_for(project, &item.id);
            let stop_fn = || stop.load(Ordering::SeqCst);
            let mut progress = |phase: &str, detail: &str| {
                let (phase, detail) = (phase.to_string(), detail.to_string());
                self.update(project, |s| {
                    if let Some(c) = s.current.as_mut() {
                        c.phase = phase;
                        c.detail = detail;
                    }
                });
            };
            let usage_home = self.home.clone();
            let mut usage = |v: &serde_json::Value| {
                let mut u = self.usage.lock().unwrap();
                apply_rate_event(&mut u, v, now());
                write_json(&usage_home.join("usage.json"), &*u);
            };
            let mut run = ItemRun { settings: &settings, project: &path, id: &item.id, attempt, stop: &stop_fn, progress: &mut progress, usage: &mut usage };
            let outcome = runner::run_item(&mut run);
            self.give_slot();
            self.update(project, |s| s.current = None);
            (self.notify)();

            match outcome {
                Err(e) => return Err(format!("{}: {e}", item.id)),
                Ok(Outcome::Done { push_error, .. }) => {
                    landed = true;
                    self.update(project, |s| {
                        s.attempts.remove(&item.id);
                    });
                    if let Some(e) = push_error {
                        return Err(format!("Push failed: {e}"));
                    }
                }
                Ok(Outcome::NeedsInput { .. }) => self.update(project, |s| {
                    s.attempts.remove(&item.id);
                }),
                Ok(Outcome::Interrupted { limited: true, resets_at, .. }) => {
                    let until = resets_at.unwrap_or(now() + 30 * 60) + 120;
                    {
                        let mut u = self.usage.lock().unwrap();
                        u.warning_until = Some(until);
                        write_json(&self.home.join("usage.json"), &*u);
                    }
                }
                Ok(Outcome::Interrupted { reason, .. }) => {
                    if stop.load(Ordering::SeqCst) {
                        return Ok(());
                    }
                    self.update(project, |s| {
                        s.attempts.insert(item.id.clone(), attempt);
                        s.message = Some(format!("{}: {reason}; retrying", item.id));
                    });
                }
                Ok(Outcome::Blocked { message }) => {
                    self.update(project, |s| {
                        s.mode = Mode::Blocked;
                        s.blocked_item = Some(item.id.clone());
                        s.message = Some(message);
                    });
                    return Ok(());
                }
            }
        }
    }

    // ----- Needs input -----

    /// Amit's answer: the card goes back to the top of Open with it.
    pub fn answer(&self, project: &str, id: &str, answer: &str) -> Result<(), String> {
        let a = answer.trim();
        if a.is_empty() {
            return Err("empty answer".into());
        }
        runner::backlog_commit(Path::new(project), &format!("{id}: answered (Baton)"), |src| {
            bookkeeping::move_item(src, id, "Open items", Some(&format!("Answer: {a}")))
        })?;
        (self.notify)();
        Ok(())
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
            s.current = None;
            s.message = Some("Updated".into());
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
    fn triage_output_is_the_structured_answer() {
        let ok = r#"{"is_error":false,"result":"","structured_output":{"type":"bug","group":null,"text":"x","letter":"B","duplicateOf":null}}"#;
        let got: serde_json::Value = serde_json::from_str(&parse_triage_output(ok).unwrap()).unwrap();
        assert_eq!(got["type"], "bug");
        let as_text = r#"{"result":"{\"type\":\"ux\"}"}"#;
        assert_eq!(parse_triage_output(as_text).unwrap(), r#"{"type":"ux"}"#);
        assert!(parse_triage_output(r#"{"is_error":true,"result":"Not logged in"}"#).unwrap_err().contains("Not logged in"));
        assert!(parse_triage_output("nope").is_err());
        assert!(serde_json::from_str::<serde_json::Value>(TRIAGE_SCHEMA).is_ok());
    }

    #[test]
    fn card_models_store_validate_and_clear() {
        let tmp = tempfile::tempdir().unwrap();
        let m = Manager::new(tmp.path().join("home"), String::new(), Box::new(|| {}));
        let p = tmp.path().join("projects/demo").to_string_lossy().to_string();
        assert!(m.card_models(&p).is_empty());
        m.set_card_model(&p, "A1", Some("opus".into()), Some("high".into())).unwrap();
        m.set_card_model(&p, "A2", Some("haiku".into()), None).unwrap();
        let all = m.card_models(&p);
        assert_eq!(all["A1"], CardModel { model: Some("opus".into()), effort: Some("high".into()) });
        assert_eq!(all["A2"].effort, None);
        assert!(tmp.path().join("home/models/demo.json").exists());
        assert!(!tmp.path().join("home/models/demo.json.tmp").exists());
        assert!(m.set_card_model(&p, "A1", Some("gpt".into()), None).unwrap_err().contains("Unknown model"));
        assert!(m.set_card_model(&p, "A1", None, Some("max".into())).unwrap_err().contains("Unknown effort"));
        assert_eq!(m.card_models(&p)["A1"].model.as_deref(), Some("opus"));
        m.set_card_model(&p, "a1", None, None).unwrap();
        assert!(!m.card_models(&p).contains_key("A1"));
        assert!(m.card_models(&p).contains_key("A2"));
    }

    #[test]
    fn the_run_reads_the_items_stored_setting() {
        let tmp = tempfile::tempdir().unwrap();
        let m = Manager::new(tmp.path().join("home"), String::new(), Box::new(|| {}));
        let p = tmp.path().join("projects/demo").to_string_lossy().to_string();
        m.set_card_model(&p, "A1", Some("opus".into()), Some("high".into())).unwrap();
        assert!(m.settings_for(&p, "A1").agent_cmd.contains("--model opus --effort high"));
        assert!(m.settings_for(&p, "A2").agent_cmd.contains("--model sonnet --effort medium"));
        // The project default fills what an item does not set itself.
        m.set_card_model(&p, PROJECT_KEY, Some("haiku".into()), Some("low".into())).unwrap();
        assert!(m.settings_for(&p, "A2").agent_cmd.contains("--model haiku --effort low"));
        assert!(m.settings_for(&p, "A1").agent_cmd.contains("--model opus --effort high"));
        m.set_card_model(&p, "A3", Some("opus".into()), None).unwrap();
        assert!(m.settings_for(&p, "A3").agent_cmd.contains("--model opus --effort low"));
        // A stand-in agent runs as written, with nothing appended.
        m.set_config(Config { agent_cmd: "true".into(), ..Config::default() });
        assert_eq!(m.settings_for(&p, "A1").agent_cmd, "true");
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
    fn triage_refuses_a_stand_in_agent() {
        let tmp = tempfile::tempdir().unwrap();
        let m = Manager::new(tmp.path().to_path_buf(), String::new(), Box::new(|| {}));
        m.set_config(Config { agent_cmd: "true".into(), ..Config::default() });
        assert!(m.triage(".", "x").unwrap_err().contains("stand-in"));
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
        fs::write(project.join("backlog.md"), "## Open items\n- [ ] **A1** `feat` one\n- [ ] **A2** `feat` two\n- [ ] **A3** `feat` ask\n\n## Parked\n").unwrap();
        sh(&project, "git add -A && git commit -qm init");
        let home = tmp.path().join("home");
        let m = Manager::new(home.clone(), std::env::var("PATH").unwrap(), Box::new(|| {}));
        // The fake agent asks a question on A3, else writes a file named after the item.
        let agent = r#"p=$(cat); id=$(printf '%s' "$p" | sed -n 's/^Backlog item \([A-Z0-9]*\).*/\1/p' | head -1);
if [ "$id" = A3 ]; then printf '%s\n' '{"type":"result","subtype":"success","is_error":false,"structured_output":{"status":"needs_input","summary":"","question":"Red or blue?"}}';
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
        assert_eq!(state.message.as_deref(), None);
        assert!(project.join("A1.txt").exists() && project.join("A2.txt").exists());
        let backlog = fs::read_to_string(project.join("backlog.md")).unwrap();
        let needs = backlog.find("## Needs input").expect("Needs input section");
        assert!(backlog[needs..].contains("- [ ] **A3** `feat` ask\n  - Question: Red or blue?\n"), "{backlog}");

        // Answering puts it back on top of Open with the answer; the next run sees it.
        m.answer(&p, "A3", "Blue").unwrap();
        let backlog = fs::read_to_string(project.join("backlog.md")).unwrap();
        let open = backlog.find("## Open items").unwrap();
        let needs = backlog.find("## Needs input").unwrap();
        assert!(backlog[open..needs].contains("- [ ] **A3** `feat` ask\n  - Question: Red or blue?\n  - Answer: Blue\n"), "{backlog}");
        assert_eq!(bookkeeping::first_open_item(&backlog).unwrap().id, "A3");

        // State survives a restart; recovery leaves it stopped.
        assert!(state_file(&home, &p).exists());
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
}
