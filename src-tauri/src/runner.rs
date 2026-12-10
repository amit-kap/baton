//! The agent runner: one backlog item, end to end.
//!
//! worktree → install → agent → verdict → commit → squash → rebase →
//! bookkeeping → guard → verify → publish to `main` → push → clean up.
//!
//! The agent only edits files. Everything else happens here, and the
//! runner's own verify on the exact commit that lands is the truth
//! (docs/runner-design.md, sections 1–3).

use crate::asks;
use crate::bookkeeping;
use crate::runlog;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::os::unix::process::CommandExt;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

// ---------- settings ----------

/// What the runner needs from outside: where things live and how to run the agent.
#[derive(Clone, Debug)]
pub struct Settings {
    /// `~/Library/Application Support/Baton` (or `BATON_HOME`).
    pub home: PathBuf,
    /// Shell command for the agent, run in the item worktree with the prompt on stdin.
    pub agent_cmd: String,
    /// PATH for every child (a GUI app does not inherit the shell's).
    pub path_env: String,
    pub verify_timeout: Duration,
    pub install_timeout: Duration,
    /// No output from the agent for this long counts as a stall.
    pub stall_timeout: Duration,
    pub agent_timeout: Duration,
}

pub const VERDICT_SCHEMA: &str = r#"{"type":"object","properties":{"status":{"type":"string","enum":["done","needs_input","failed"]},"summary":{"type":"string"},"question":{"type":"string"},"options":{"type":"array","items":{"type":"string"}},"decisions":{"type":"integer"}},"required":["status","summary","question"]}"#;

/// The real agent: Claude Code headless (docs/runner-design.md, section 1).
/// `model` and `effort` are the item's own setting (defaults when none is stored).
/// `verify` is the project's Verify command: the agent may run every program in it.
pub fn claude_cmd(claude: &str, model: &str, effort: &str, verify: Option<&str>) -> String {
    let extra = verify.map(verify_tools).unwrap_or_default();
    let head = [
        claude,
        "-p",
        "Implement the backlog item given on stdin. Follow AGENTS.md.",
        "--output-format",
        "stream-json",
        "--verbose",
        "--include-partial-messages",
        "--json-schema",
        VERDICT_SCHEMA,
        "--permission-mode",
        "acceptEdits",
        "--permission-prompts",
        "none",
        "--allowedTools",
        "Bash(pnpm *)",
        "Bash(npm *)",
        "Bash(npx *)",
        "Bash(node *)",
    ];
    let tail = [
        "--disallowedTools",
        "Bash(git push *)",
        "Bash(git worktree *)",
        "Bash(git checkout *)",
        "Bash(git switch *)",
        "Bash(git commit *)",
        "--strict-mcp-config",
        "--max-turns",
        "150",
        "--model",
        model,
        "--effort",
        effort,
    ];
    head.iter()
        .copied()
        .chain(extra.iter().map(String::as_str))
        .chain(tail.iter().copied())
        .map(shell_quote)
        .collect::<Vec<_>>()
        .join(" ")
}

/// Allow rules for each program the Verify command runs, so the agent can
/// check its work: `npm test && cargo test` gives `Bash(npm *)`, `Bash(cargo *)`
/// and their bare forms. git is never added: its limits stay as they are.
pub fn verify_tools(verify: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for part in verify.split(|c| c == '&' || c == '|' || c == ';' || c == '\n') {
        let Some(prog) = part.split_whitespace().find(|w| !w.contains('=')) else { continue };
        let prog = prog.trim_start_matches('(');
        if prog.is_empty() || prog == "git" || !prog.chars().all(|c| c.is_ascii_alphanumeric() || "-_./".contains(c)) {
            continue;
        }
        for rule in [format!("Bash({prog} *)"), format!("Bash({prog})")] {
            if !out.contains(&rule) {
                out.push(rule);
            }
        }
    }
    out
}

pub fn shell_quote(s: &str) -> String {
    if !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || "-_./=:@".contains(c)) {
        return s.to_string();
    }
    format!("'{}'", s.replace('\'', r"'\''"))
}

/// The user's login-shell PATH, read once.
pub fn login_path() -> String {
    static PATH: OnceLock<String> = OnceLock::new();
    PATH.get_or_init(|| {
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
        Command::new(shell)
            .args(["-ilc", "printf %s \"$PATH\""])
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output()
            .ok()
            .and_then(|o| String::from_utf8(o.stdout).ok())
            .map(|p| p.lines().last().unwrap_or("").to_string())
            .filter(|p| p.contains('/'))
            .unwrap_or_else(|| std::env::var("PATH").unwrap_or_default())
    })
    .clone()
}

// ---------- process helpers ----------

fn base_command(path_env: &str, program: &str) -> Command {
    let mut c = Command::new(program);
    c.env("PATH", path_env);
    // Runs stay on the plan login, never an API key, and never look like a
    // nested session of whoever started Baton.
    for (k, _) in std::env::vars() {
        if k.starts_with("ANTHROPIC_") || k.starts_with("CLAUDE") {
            c.env_remove(k);
        }
    }
    c
}

/// `git` for other modules (ship).
pub(crate) fn git_run(dir: &Path, args: &[&str]) -> Result<String, String> {
    git(dir, args)
}

fn git(dir: &Path, args: &[&str]) -> Result<String, String> {
    let out = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes")
        .env("GIT_EDITOR", "true")
        .output()
        .map_err(|e| format!("git: {e}"))?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).trim_end().to_string())
    } else {
        Err(format!(
            "git {}: {}",
            args.join(" "),
            String::from_utf8_lossy(&out.stderr).trim()
        ))
    }
}

fn git_ok(dir: &Path, args: &[&str]) -> bool {
    git(dir, args).is_ok()
}

/// Run `cmd` through `sh -c` in `dir`, output appended to `log`, killed after `timeout`.
pub(crate) fn sh_logged(s: &Settings, dir: &Path, cmd: &str, log: &Path, timeout: Duration) -> Result<(), String> {
    let file = fs::OpenOptions::new().create(true).append(true).open(log).map_err(|e| e.to_string())?;
    let mut child = base_command(&s.path_env, "/bin/sh")
        .args(["-c", cmd])
        .current_dir(dir)
        .stdin(Stdio::null())
        .stdout(file.try_clone().map_err(|e| e.to_string())?)
        .stderr(file)
        .process_group(0)
        .spawn()
        .map_err(|e| format!("{cmd}: {e}"))?;
    let start = Instant::now();
    loop {
        if let Some(st) = child.try_wait().map_err(|e| e.to_string())? {
            return if st.success() { Ok(()) } else { Err(format!("`{cmd}` failed ({st})")) };
        }
        if start.elapsed() > timeout {
            kill_group(&mut child);
            return Err(format!("`{cmd}` timed out after {} min", timeout.as_secs() / 60));
        }
        std::thread::sleep(Duration::from_millis(200));
    }
}

fn kill_group(child: &mut Child) {
    let pid = child.id() as i32;
    for sig in ["-INT", "-TERM"] {
        let _ = Command::new("kill").args([sig, &format!("-{pid}")]).status();
        for _ in 0..50 {
            if matches!(child.try_wait(), Ok(Some(_))) {
                return;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    }
    let _ = Command::new("kill").args(["-KILL", &format!("-{pid}")]).status();
    let _ = child.wait();
}

pub(crate) fn tail(path: &Path, lines: usize) -> String {
    let text = fs::read_to_string(path).unwrap_or_default();
    let all: Vec<&str> = text.lines().collect();
    all[all.len().saturating_sub(lines)..].join("\n")
}

pub(crate) fn today() -> String {
    Command::new("date")
        .arg("+%Y-%m-%d")
        .output()
        .ok()
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .map(|s| s.trim().to_string())
        .unwrap_or_default()
}

fn new_run_id() -> String {
    let ns = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default();
    format!("{}-{}", ns.as_secs(), ns.subsec_nanos() % 100_000)
}

// ---------- project facts ----------

/// The `Verify:` command from AGENTS.md on `main`, e.g. "Verify: `pnpm verify`".
pub fn verify_command(project: &Path) -> Option<String> {
    let agents = git(project, &["show", "main:AGENTS.md"]).ok()?;
    agents.lines().find_map(|l| {
        let rest = l.trim().trim_start_matches(['-', '*', ' ']).strip_prefix("Verify:")?;
        let start = rest.find('`')? + 1;
        let end = rest[start..].find('`')? + start;
        Some(rest[start..end].to_string()).filter(|c| !c.trim().is_empty())
    })
}

pub(crate) fn install_command(dir: &Path) -> Option<&'static str> {
    if dir.join("pnpm-lock.yaml").exists() {
        Some("pnpm install --frozen-lockfile --prefer-offline")
    } else if dir.join("package-lock.json").exists() {
        Some("npm ci --prefer-offline --no-audit --no-fund")
    } else {
        None
    }
}

const LOCKFILES: [&str; 2] = ["pnpm-lock.yaml", "package-lock.json"];

pub(crate) fn project_name(project: &Path) -> String {
    project.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default()
}

pub(crate) fn worktree_root(project: &Path) -> PathBuf {
    let root = project.parent().unwrap_or(project);
    root.join(".baton").join("worktrees").join(project_name(project))
}

fn has_origin(project: &Path) -> bool {
    git(project, &["remote"]).map(|r| r.lines().any(|l| l == "origin")).unwrap_or(false)
}

// ---------- the locks ----------
//
// Two per project, always taken in this order: `land` (one item's tail, from
// rebase to push, minutes long) then `repo` (short: anything that reads and
// writes `main`, the user's folder, the `_ops` worktree or the worktree list).
// They live here, keyed by the project path, so every caller (the loop, the
// UI's board edits and answers) gets them without passing a handle around.

/// One mutex per project and purpose, shared by the whole app.
fn project_mutex(purpose: &'static str, project: &Path) -> Arc<Mutex<()>> {
    static LOCKS: OnceLock<Mutex<HashMap<(&'static str, PathBuf), Arc<Mutex<()>>>>> = OnceLock::new();
    let map = LOCKS.get_or_init(Default::default);
    map.lock().unwrap().entry((purpose, project.to_path_buf())).or_default().clone()
}

/// Covers "check main, publish", backlog commits, fetch and push, and
/// worktree add/remove. Also a lock file, for a second Baton.
fn with_repo_lock<T>(project: &Path, f: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
    let m = project_mutex("repo", project);
    let _guard = m.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let common = git(project, &["rev-parse", "--git-common-dir"])?;
    let common = if Path::new(&common).is_absolute() { PathBuf::from(common) } else { project.join(common) };
    let lock = common.join("baton.lock");
    for _ in 0..300 {
        match fs::OpenOptions::new().write(true).create_new(true).open(&lock) {
            Ok(mut fh) => {
                let _ = writeln!(fh, "{}", std::process::id());
                let r = f();
                let _ = fs::remove_file(&lock);
                return r;
            }
            Err(_) => {
                // A lock left by a dead process is stale.
                let pid = fs::read_to_string(&lock).ok().and_then(|p| p.trim().parse::<i32>().ok());
                let alive = pid.map(|p| Command::new("kill").args(["-0", &p.to_string()]).status().map(|s| s.success()).unwrap_or(false));
                if alive == Some(false) {
                    let _ = fs::remove_file(&lock);
                    continue;
                }
                std::thread::sleep(Duration::from_millis(100));
            }
        }
    }
    Err("repo is locked by another Baton".into())
}

// ---------- publishing to main ----------

#[derive(Debug, Clone, Serialize, PartialEq)]
pub enum PublishError {
    /// `main` moved since the commit was built; rebuild and retry.
    Moved,
    /// The user's folder has changes in the way of the fast-forward.
    Blocked(String),
    Other(String),
}

/// Move `main` from `old` to `commit` without touching the user's work:
/// a fast-forward in their folder when it is on `main`, else a compare-and-swap.
fn publish(project: &Path, old: &str, commit: &str) -> Result<(), PublishError> {
    let main = git(project, &["rev-parse", "refs/heads/main"]).map_err(PublishError::Other)?;
    if main != old {
        return Err(PublishError::Moved);
    }
    let head = git(project, &["symbolic-ref", "-q", "HEAD"]).unwrap_or_default();
    if head == "refs/heads/main" {
        git(project, &["merge", "--ff-only", "--quiet", commit]).map_err(PublishError::Blocked)?;
    } else {
        git(project, &["update-ref", "refs/heads/main", commit, old]).map_err(PublishError::Other)?;
    }
    Ok(())
}

/// Bring local `main` up to `origin/main` when that is a fast-forward.
/// The fetch is under the lock too: two at once fight over `origin/main`.
fn sync_from_origin(project: &Path) -> Result<(), String> {
    if !has_origin(project) {
        return Ok(());
    }
    with_repo_lock(project, || {
        git(project, &["fetch", "--quiet", "origin", "main"])?;
        let main = git(project, &["rev-parse", "refs/heads/main"])?;
        let remote = match git(project, &["rev-parse", "refs/remotes/origin/main"]) {
            Ok(r) => r,
            Err(_) => return Ok(()),
        };
        if main == remote || git_ok(project, &["merge-base", "--is-ancestor", &remote, &main]) {
            return Ok(()); // up to date, or local is ahead (an earlier push failed)
        }
        if !git_ok(project, &["merge-base", "--is-ancestor", &main, &remote]) {
            return Err("main and origin/main have split; settle it by hand".into());
        }
        publish(project, &main, &remote).map_err(|e| match e {
            PublishError::Blocked(m) => format!("your folder blocks pulling origin/main: {m}"),
            PublishError::Moved => "main moved; try again".into(),
            PublishError::Other(m) => m,
        })
    })
}

/// Push `main`, one push at a time per project (two would race on `origin/main`).
pub fn push(project: &Path) -> Result<bool, String> {
    if !has_origin(project) {
        return Ok(false);
    }
    with_repo_lock(project, || git(project, &["push", "--quiet", "origin", "main"]).map(|_| true))
}

/// Before any work on a project (develop process, section 5): fetch, push the
/// commits on `main` that GitHub lacks, and refuse when the folder has
/// uncommitted files. The error is the message to show: `uncommitted files: a, b`.
pub fn prepare(project: &Path) -> Result<(), String> {
    let dirty = git(project, &["status", "--porcelain"])?;
    if !dirty.is_empty() {
        let mut names: Vec<String> = dirty.lines().map(|l| l.get(3..).unwrap_or(l).trim().trim_matches('"').to_string()).collect();
        names.sort();
        let more = names.len().saturating_sub(8);
        names.truncate(8);
        let tail = if more > 0 { format!(" and {more} more") } else { String::new() };
        return Err(format!("uncommitted files: {}{tail}", names.join(", ")));
    }
    if !has_origin(project) {
        return Ok(());
    }
    sync_from_origin(project)?;
    let ahead = git(project, &["rev-list", "--count", "refs/remotes/origin/main..refs/heads/main"]).unwrap_or_default();
    if !ahead.is_empty() && ahead != "0" {
        push(project).map_err(|e| format!("main is not pushed: {e}"))?;
    }
    Ok(())
}

/// What GitHub does not have, for the run report: commits on `main`, and
/// `item/*` branches that are not on origin (or are behind the local one).
pub fn not_pushed(project: &Path) -> Vec<String> {
    if !has_origin(project) {
        return vec!["no remote named origin".into()];
    }
    let _ = with_repo_lock(project, || git(project, &["fetch", "--quiet", "--prune", "origin"]).map(|_| ()));
    let mut out = Vec::new();
    let ahead = git(project, &["rev-list", "--count", "refs/remotes/origin/main..refs/heads/main"]).unwrap_or_default();
    if !ahead.is_empty() && ahead != "0" {
        out.push(format!("{ahead} commit{} on main", if ahead == "1" { "" } else { "s" }));
    }
    let branches = git(project, &["for-each-ref", "--format=%(refname:short)", "refs/heads/item/"]).unwrap_or_default();
    for b in branches.lines().filter(|b| !b.is_empty()) {
        let remote = format!("refs/remotes/origin/{b}");
        if !git_ok(project, &["merge-base", "--is-ancestor", &format!("refs/heads/{b}"), &remote]) {
            out.push(format!("branch {b}"));
        }
    }
    out
}

// ---------- the agent ----------

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Verdict {
    pub status: String,
    #[serde(default)]
    pub summary: String,
    #[serde(default)]
    pub question: String,
    #[serde(default)]
    pub options: Vec<String>,
}

/// What the agent's stream reports about the run, for the run log.
#[derive(Debug, Default, Clone)]
pub struct AgentStats {
    pub model: Option<String>,
    pub cost_usd: Option<f64>,
    pub turns: Option<u32>,
    pub input_tokens: Option<u64>,
    pub output_tokens: Option<u64>,
    pub cache_read_tokens: Option<u64>,
    pub cache_creation_tokens: Option<u64>,
    pub tool_calls: u32,
    pub denied: u32,
}

#[derive(Debug, Default)]
pub struct AgentResult {
    pub verdict: Option<Verdict>,
    /// Why there is no usable verdict.
    pub problem: Option<String>,
    /// A usage-limit rejection: requeue, don't ask.
    pub limited: bool,
    pub resets_at: Option<i64>,
    pub stats: AgentStats,
}

/// Read one stream-json event line into what the runner cares about.
/// What the agent is doing, from one stream-json line: its latest tool call
/// in a few words ("Editing Board.tsx", "Running npm test").
pub fn activity(line: &str) -> Option<String> {
    let v: serde_json::Value = serde_json::from_str(line).ok()?;
    if v["type"] != "assistant" {
        return None;
    }
    let tool = v["message"]["content"].as_array()?.iter().rev().find(|c| c["type"] == "tool_use")?;
    let input = &tool["input"];
    let file = || {
        input["file_path"].as_str().or(input["notebook_path"].as_str()).map(|p| p.rsplit('/').next().unwrap_or(p).to_string())
    };
    let short = |s: &str| {
        let s = s.lines().next().unwrap_or("").trim();
        if s.chars().count() > 60 { format!("{}…", s.chars().take(59).collect::<String>()) } else { s.to_string() }
    };
    let name = tool["name"].as_str()?;
    Some(match name {
        "Edit" | "MultiEdit" | "NotebookEdit" => format!("Editing {}", file()?),
        "Write" => format!("Writing {}", file()?),
        "Read" => format!("Reading {}", file()?),
        "Bash" => match input["description"].as_str().filter(|d| !d.trim().is_empty()) {
            Some(d) => short(d),
            None => format!("Running {}", short(input["command"].as_str()?)),
        },
        "Grep" | "Glob" => format!("Searching for {}", short(input["pattern"].as_str()?)),
        "TodoWrite" => "Updating its to-do list".into(),
        "Task" | "Agent" => "Starting a helper agent".into(),
        "WebFetch" | "WebSearch" => "Looking something up online".into(),
        other => other.to_string(),
    })
}

pub fn read_event(line: &str, out: &mut AgentResult, usage: &mut dyn FnMut(&serde_json::Value)) {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(line) else { return };
    match v["type"].as_str() {
        Some("system") if v["subtype"].as_str() == Some("init") => {
            out.stats.model = v["model"].as_str().map(str::to_string);
        }
        Some("assistant") => {
            // Each tool call appears exactly once as a `tool_use` block of an assistant line.
            let calls = v["message"]["content"].as_array().map(|c| c.iter().filter(|b| b["type"] == "tool_use").count()).unwrap_or(0);
            out.stats.tool_calls += calls as u32;
        }
        Some("rate_limit_event") => {
            usage(&v);
            let info = if v["rate_limit_info"].is_object() { &v["rate_limit_info"] } else { &v };
            if info["status"].as_str() == Some("rejected") {
                out.limited = true;
                out.resets_at = info["resetsAt"].as_i64().or(info["resets_at"].as_i64());
            }
        }
        Some("result") => {
            let subtype = v["subtype"].as_str().unwrap_or("");
            let text = v["result"].as_str().unwrap_or("");
            // Read before the error return below, so a failed run keeps its cost.
            let st = &mut out.stats;
            st.cost_usd = v["total_cost_usd"].as_f64();
            st.turns = v["num_turns"].as_u64().map(|n| n as u32);
            st.input_tokens = v["usage"]["input_tokens"].as_u64();
            st.output_tokens = v["usage"]["output_tokens"].as_u64();
            st.cache_read_tokens = v["usage"]["cache_read_input_tokens"].as_u64();
            st.cache_creation_tokens = v["usage"]["cache_creation_input_tokens"].as_u64();
            st.denied = v["permission_denials"].as_array().map(|a| a.len() as u32).unwrap_or(0);
            if text.contains("hit your session limit") || text.contains("hit your weekly limit") || text.contains("usage limit") {
                out.limited = true;
            }
            if v["is_error"].as_bool() == Some(true) || subtype != "success" {
                out.problem = Some(format!("run ended: {} {}", subtype, text.chars().take(300).collect::<String>()));
                return;
            }
            match serde_json::from_value::<Verdict>(v["structured_output"].clone()) {
                Ok(verdict) => out.verdict = Some(verdict),
                Err(_) => out.problem = Some("run ended without a verdict".into()),
            }
        }
        _ => {}
    }
}

/// Run the agent in `dir` with `prompt` on stdin; events go to `events`.
/// `stop` asks it to end (SIGINT → SIGTERM → SIGKILL on its process group).
fn run_agent(
    s: &Settings,
    dir: &Path,
    prompt: &str,
    events: &Path,
    stop: &dyn Fn() -> bool,
    usage: &mut dyn FnMut(&serde_json::Value),
    progress: &mut dyn FnMut(&str, &str),
) -> Result<AgentResult, String> {
    let mut doing = String::new();
    let mut child = base_command(&s.path_env, "/bin/sh")
        .args(["-c", &s.agent_cmd])
        .current_dir(dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .process_group(0)
        .spawn()
        .map_err(|e| format!("agent: {e}"))?;
    child.stdin.take().unwrap().write_all(prompt.as_bytes()).map_err(|e| e.to_string())?;

    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    let last_seen = Arc::new(Mutex::new(Instant::now()));
    let (tx, rx) = std::sync::mpsc::channel::<String>();
    {
        let last_seen = last_seen.clone();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                *last_seen.lock().unwrap() = Instant::now();
                if tx.send(line).is_err() {
                    break;
                }
            }
        });
    }
    let err_path = events.with_file_name("agent-stderr.log");
    std::thread::spawn(move || {
        if let Ok(mut f) = fs::File::create(err_path) {
            let _ = std::io::copy(&mut BufReader::new(stderr), &mut f);
        }
    });

    let mut log = fs::File::create(events).map_err(|e| e.to_string())?;
    let mut result = AgentResult::default();
    let start = Instant::now();
    loop {
        while let Ok(line) = rx.try_recv() {
            let _ = writeln!(log, "{line}");
            read_event(&line, &mut result, usage);
            if let Some(now) = activity(&line).filter(|a| *a != doing) {
                progress("agent", &now);
                doing = now;
            }
        }
        if let Some(st) = child.try_wait().map_err(|e| e.to_string())? {
            // Drain what is left.
            std::thread::sleep(Duration::from_millis(50));
            while let Ok(line) = rx.try_recv() {
                let _ = writeln!(log, "{line}");
                read_event(&line, &mut result, usage);
            }
            if !st.success() && result.problem.is_none() && !result.limited {
                result.problem = Some(format!("agent exited with {st}"));
            }
            if result.verdict.is_none() && result.problem.is_none() {
                result.problem = Some("run ended without a verdict".into());
            }
            return Ok(result);
        }
        let quiet = last_seen.lock().unwrap().elapsed();
        if stop() || quiet > s.stall_timeout || start.elapsed() > s.agent_timeout {
            kill_group(&mut child);
            let why = if stop() {
                "stopped"
            } else if quiet > s.stall_timeout {
                "stalled: no output for too long"
            } else {
                "took too long"
            };
            return Err(why.into());
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

/// `previous` is what the item's branch already holds (`earlier_work`); empty on a fresh branch.
fn prompt_for(item: &bookkeeping::Item, verify: &str, attempt: u32, previous: &str) -> String {
    let mut p = format!(
        "Backlog item {id} (`{ty}`):\n\n{text}\n",
        id = item.id,
        ty = item.item_type.clone().unwrap_or_default(),
        text = item.text
    );
    for e in &item.extra {
        p.push_str(e);
        p.push('\n');
    }
    p.push_str(&format!(
        "\nRules for this run:\n\
         1. Work only in this folder. Do not use git at all: no commit, branch, checkout or push. Baton commits for you.\n\
         2. Do not start dev servers or background commands.\n\
         3. Do not edit backlog.md, changelog.md or the concept.md header; Baton does that.\n\
         4. Do not weaken checks: no edits to test, lint or type config, package.json scripts or AGENTS.md, and no deleting tests.\n\
         5. When done, make sure `{verify}` passes.\n\
         6. End with the verdict: status done (summary: one short sentence for the commit message, what changed for the user, under 20 words), \
         needs_input (with one clear question for Amit, and options if useful), or failed (say why in question).\n"
    ));
    if !previous.trim().is_empty() {
        // A usage limit or Stop parks the work without counting an attempt, so attempt 1 can have some too.
        let lead = if attempt > 1 {
            format!("This is attempt {attempt}. The branch already holds earlier work:")
        } else {
            "An earlier run of this item was stopped before it finished. The branch already holds its work; check it and continue from it:".to_string()
        };
        p.push_str(&format!("\n{lead}\n{previous}\n"));
    }
    p
}

/// What the item's branch holds beyond `main`, as a diff stat. Parked work is
/// always committed (`park`), so this is the committed difference, without
/// what install wrote or what landed on `main` since the branch was cut.
fn earlier_work(worktree: &Path) -> String {
    git(worktree, &["diff", "--stat", "main...HEAD"]).unwrap_or_default()
}

// ---------- the safety-net guard ----------

/// Changes to the checks themselves go to Amit instead of merging.
pub fn guard(changed: &[(String, String)], package_diff: &str) -> Option<String> {
    for (status, path) in changed {
        let name = Path::new(path).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        let is_test = name.contains(".test.") || name.contains(".spec.") || path.starts_with("tests/") || path.contains("/tests/");
        if status.starts_with('D') && is_test {
            return Some(format!("this change deletes a test: {path}"));
        }
        let config = path == "AGENTS.md"
            || path.starts_with(".github/")
            || name.starts_with("tsconfig")
            || name.starts_with("vitest.config")
            || name.starts_with("vite.config")
            || name.starts_with("playwright.config")
            || name.starts_with("eslint.config")
            || name.starts_with(".eslintrc")
            || name.starts_with("biome.json")
            || name.starts_with(".prettierrc");
        if config {
            return Some(format!("this change touches the checks: {path}"));
        }
    }
    let mut in_scripts = false;
    for line in package_diff.lines() {
        let body = line.get(1..).unwrap_or("").trim();
        if body.starts_with("\"scripts\"") {
            in_scripts = true;
        } else if in_scripts && body.starts_with('}') {
            in_scripts = false;
        }
        if in_scripts && (line.starts_with('+') || line.starts_with('-')) && !line.starts_with("+++") && !line.starts_with("---") {
            return Some("this change edits package.json scripts".into());
        }
    }
    None
}

// ---------- one item ----------

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Outcome {
    /// Merged into main; `pushed` is false when there is no origin.
    Done { commit: String, pushed: bool, push_error: Option<String> },
    /// Card moved to Needs input with this question.
    NeedsInput { question: String },
    /// Back to the top of Open (stopped, crashed once, usage limit).
    Interrupted { reason: String, limited: bool, resets_at: Option<i64> },
    /// Merged work waits: the user's folder blocks the fast-forward.
    Blocked { message: String },
}

/// Progress for the UI: (phase, detail).
pub type Progress<'a> = &'a mut dyn FnMut(&str, &str);

pub struct ItemRun<'a> {
    pub settings: &'a Settings,
    pub project: &'a Path,
    pub id: &'a str,
    pub attempt: u32,
    pub stop: &'a dyn Fn() -> bool,
    pub progress: Progress<'a>,
    pub usage: &'a mut dyn FnMut(&serde_json::Value),
    /// The item's model and effort, as set for this run (for the run log).
    pub model: String,
    pub effort: String,
    /// The usage windows now, in percent (for the run log).
    pub usage_pct: &'a dyn Fn() -> runlog::UsagePct,
}

struct Paths {
    worktree: PathBuf,
    branch: String,
    run_dir: PathBuf,
}

fn paths(s: &Settings, project: &Path, id: &str, run_id: &str) -> Paths {
    let lid = id.to_lowercase();
    Paths {
        worktree: worktree_root(project).join(&lid),
        branch: format!("item/{id}"),
        run_dir: s.home.join("runs").join(project_name(project)).join(&lid).join(run_id),
    }
}

/// An item's worktree and branch, outside a run (no run folder).
fn item_paths(project: &Path, id: &str) -> Paths {
    let lid = id.to_lowercase();
    Paths { worktree: worktree_root(project).join(&lid), branch: format!("item/{id}"), run_dir: PathBuf::new() }
}

fn branch_exists(project: &Path, branch: &str) -> bool {
    git_ok(project, &["rev-parse", "--verify", "--quiet", &format!("refs/heads/{branch}")])
}

/// Adding and removing worktrees edits the repo's shared worktree list, so
/// items running side by side take turns.
fn ensure_worktree(project: &Path, p: &Paths) -> Result<(), String> {
    if p.worktree.join(".git").exists() {
        return Ok(());
    }
    with_repo_lock(project, || add_worktree(project, p))
}

fn add_worktree(project: &Path, p: &Paths) -> Result<(), String> {
    if p.worktree.exists() {
        fs::remove_dir_all(&p.worktree).map_err(|e| e.to_string())?;
    }
    let _ = git(project, &["worktree", "prune"]);
    fs::create_dir_all(p.worktree.parent().unwrap()).map_err(|e| e.to_string())?;
    let wt = p.worktree.to_string_lossy().to_string();
    // A branch Amit may have pushed from elsewhere, or that an earlier run pushed.
    let remote_ref = format!("refs/remotes/origin/{}", p.branch);
    if has_origin(project) {
        let _ = git(project, &["fetch", "--quiet", "origin", &p.branch]);
    }
    let remote = git_ok(project, &["rev-parse", "--verify", "--quiet", &remote_ref]);
    if !branch_exists(project, &p.branch) && remote {
        git(project, &["worktree", "add", "--quiet", "-b", &p.branch, &wt, &remote_ref])?;
    }
    if branch_exists(project, &p.branch) {
        if !p.worktree.join(".git").exists() {
            git(project, &["worktree", "add", "--quiet", &wt, &p.branch])?;
        }
        if remote && git_ok(project, &["merge-base", "--is-ancestor", &p.branch, &remote_ref]) {
            let _ = git(&p.worktree, &["merge", "--quiet", "--ff-only", &remote_ref]);
        }
        // A parked branch was cut from an older main: bring in what landed since
        // (fixes to install or Verify included). On a conflict keep the old base;
        // the rebase before publishing reports it.
        let merged = git(&p.worktree, &["-c", "user.name=Baton", "-c", "user.email=baton@localhost", "merge", "--quiet", "--no-edit", "main"]);
        if merged.is_err() {
            let _ = git(&p.worktree, &["merge", "--abort"]);
        }
    } else {
        git(project, &["worktree", "add", "--quiet", "-b", &p.branch, &wt, "main"])?;
    }
    Ok(())
}

fn remove_worktree(project: &Path, p: &Paths, drop_branch: bool) {
    let _ = with_repo_lock(project, || {
        let wt = p.worktree.to_string_lossy().to_string();
        let _ = git(project, &["worktree", "remove", "--force", &wt]);
        if p.worktree.exists() {
            let _ = fs::remove_dir_all(&p.worktree);
        }
        let _ = git(project, &["worktree", "prune"]);
        if drop_branch {
            let _ = git(project, &["branch", "-D", &p.branch]);
        }
        Ok(())
    });
}

/// Stop for now: commit any work to the item's branch and remove the worktree.
/// A branch with no work of its own is dropped, so the next start begins from main.
fn park(project: &Path, p: &Paths, id: &str) {
    if p.worktree.exists() {
        let _ = commit_all(&p.worktree, &format!("{id}: work in progress (Baton)"));
    }
    let empty = git_ok(project, &["merge-base", "--is-ancestor", &p.branch, "main"]);
    remove_worktree(project, p, empty);
}

/// Commit whatever is in the worktree; true if there was something.
fn commit_all(wt: &Path, message: &str) -> Result<bool, String> {
    git(wt, &["add", "-A"])?;
    if git_ok(wt, &["diff", "--cached", "--quiet"]) {
        return Ok(false);
    }
    git(wt, &["-c", "user.name=Baton", "-c", "user.email=baton@localhost", "commit", "--quiet", "-m", message])?;
    Ok(true)
}

fn commit_identity(project: &Path) -> Vec<String> {
    // Squash commits carry the user's own identity when git has one.
    let name = git(project, &["config", "user.name"]).unwrap_or_else(|_| "Baton".into());
    let email = git(project, &["config", "user.email"]).unwrap_or_else(|_| "baton@localhost".into());
    vec!["-c".into(), format!("user.name={name}"), "-c".into(), format!("user.email={email}")]
}

/// Push the item's branch to `origin`, if the branch exists and there is an origin.
fn push_branch(project: &Path, branch: &str) -> Result<(), String> {
    if !has_origin(project) || !branch_exists(project, branch) {
        return Ok(());
    }
    with_repo_lock(project, || git(project, &["push", "--quiet", "origin", branch]).map(|_| ()))
}

/// Park the item (develop process, section 6): the half-done work on its branch
/// `item/<ID>`, pushed; back on `main`, a `Question:` on the item, committed as
/// `Backlog: question on <ID>` and pushed. The item stays in Open items.
fn to_needs_input(project: &Path, p: &Paths, id: &str, question: &str) -> Result<Outcome, String> {
    park(project, p, id);
    let q = question.replace('\n', " ");
    let q = if q.trim().is_empty() { "The run stopped without a question; see the run log.".to_string() } else { q };
    let branch_note = match push_branch(project, &p.branch) {
        Ok(()) => String::new(),
        Err(e) => format!(" (The branch {} was not pushed: {})", p.branch, e.lines().last().unwrap_or("")),
    };
    let note = format!("Question: {q}{branch_note}");
    backlog_action(project, |backlog, _, _| {
        Ok(FileEdit { backlog: bookkeeping::add_note(backlog, id, &note)?, changelog: None, concept: None, message: format!("Backlog: question on {id}") })
    })?;
    Ok(Outcome::NeedsInput { question: q })
}

/// The `_ops` worktree, detached, for backlog-only commits.
fn ops_worktree(project: &Path) -> Result<PathBuf, String> {
    let ops = worktree_root(project).join("_ops");
    if !ops.join(".git").exists() {
        if ops.exists() {
            fs::remove_dir_all(&ops).map_err(|e| e.to_string())?;
        }
        let _ = git(project, &["worktree", "prune"]);
        fs::create_dir_all(ops.parent().unwrap()).map_err(|e| e.to_string())?;
        git(project, &["worktree", "add", "--quiet", "--detach", &ops.to_string_lossy(), "main"])?;
    }
    Ok(ops)
}

/// Set `MAJOR.MINOR.0` in the manifests a project has (npm and Cargo, at the root and in `src-tauri/`).
fn bump_manifests(dir: &Path, version: &str) {
    for sub in ["", "src-tauri"] {
        let base = dir.join(sub);
        let crate_name = fs::read_to_string(base.join("Cargo.toml")).ok().and_then(|t| {
            let mut in_package = false;
            for l in t.lines() {
                let l = l.trim();
                if l.starts_with('[') {
                    in_package = l == "[package]";
                } else if in_package {
                    if let Some(n) = l.strip_prefix("name").and_then(|r| r.trim_start().strip_prefix('=')) {
                        return Some(n.trim().trim_matches('"').to_string());
                    }
                }
            }
            None
        });
        for name in ["package.json", "package-lock.json", "Cargo.toml", "Cargo.lock"] {
            let path = base.join(name);
            if let Ok(src) = fs::read_to_string(&path) {
                let out = bookkeeping::set_manifest_version(name, &src, version, crate_name.as_deref().unwrap_or(""));
                if out != src {
                    let _ = fs::write(&path, out);
                }
            }
        }
    }
}

/// Tag the commit that raised the version `v<version>` and push the tag. Best effort.
fn tag_release(project: &Path, version: &str, commit: &str) {
    let tag = format!("v{version}");
    if git(project, &["tag", "--force", &tag, commit]).is_ok() && has_origin(project) {
        let r = format!("refs/tags/{tag}");
        let _ = with_repo_lock(project, || git(project, &["push", "--quiet", "--force", "origin", &r]));
    }
}

/// What one board action changes: the new text of `backlog.md`, of
/// `changelog.md` when the action touches it, and the commit message.
#[derive(Debug, Clone)]
pub struct FileEdit {
    pub backlog: String,
    pub changelog: Option<String>,
    /// The new `concept.md`, when the action raises the version.
    pub concept: Option<String>,
    pub message: String,
}

/// A backlog commit that is on `main`; `pushed` says whether GitHub has it.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Landed {
    pub message: String,
    pub pushed: bool,
    /// Why it was not pushed.
    pub push_error: Option<String>,
}

/// One backlog change as one commit on `main` (develop process section 5): only
/// `backlog.md`, and `changelog.md` when the edit returns one, pushed at once.
/// The project's check runs as the pre-commit hook; when it refuses, nothing is
/// committed and the folder is untouched. A failed push keeps the commit.
/// `edit` gets `backlog.md` and `changelog.md` as they are on `main`.
pub fn backlog_action(project: &Path, edit: impl Fn(&str, &str, &str) -> Result<FileEdit, String>) -> Result<Landed, String> {
    let _ = sync_from_origin(project);
    // The folder's own uncommitted edits would be swept into the commit or block the fast-forward.
    if git(project, &["symbolic-ref", "-q", "HEAD"]).unwrap_or_default() == "refs/heads/main"
        && !git(project, &["status", "--porcelain", "--", "backlog.md", "changelog.md"])?.is_empty()
    {
        return Err("backlog.md or changelog.md has uncommitted changes in the folder; commit or restore them first".into());
    }
    let message = with_repo_lock(project, || commit_files_in_ops(project, &edit))?;
    let (pushed, push_error) = if !has_origin(project) {
        (false, Some("this project has no remote named origin".to_string()))
    } else {
        match push(project) {
            Ok(_) => (true, None),
            Err(e) => (false, Some(e)),
        }
    };
    Ok(Landed { message, pushed, push_error })
}

/// A pre-commit hook for the `_ops` worktree: the project's own hook skips a
/// detached HEAD and looks for `check.mjs` beside the worktree, so this one runs
/// the same check from where the Develop folder keeps it. `None` without a check.
fn check_hook_dir(project: &Path) -> Result<Option<PathBuf>, String> {
    let Some(check) = project.parent().map(|p| p.join("check.mjs")).filter(|c| c.is_file()) else {
        return Ok(None);
    };
    let common = git(project, &["rev-parse", "--git-common-dir"])?;
    let common = if Path::new(&common).is_absolute() { PathBuf::from(common) } else { project.join(common) };
    let dir = common.join("baton-hooks");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let q = |t: &str| format!("'{}'", t.replace('\'', "'\\''"));
    let script = format!(
        "#!/bin/sh\n# Written by Baton: the check of Develop/check.mjs before a backlog commit.\nPATH={}\nexport PATH\ntop=\"$(git rev-parse --show-toplevel)\"\nexec node {} --staged \"$top\"\n",
        q(&login_path()),
        q(&check.to_string_lossy()),
    );
    let hook = dir.join("pre-commit");
    if fs::read_to_string(&hook).ok().as_deref() != Some(script.as_str()) {
        fs::write(&hook, script).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).map_err(|e| e.to_string())?;
        }
    }
    Ok(Some(dir))
}

/// The edit as one commit on `main`, with the hook, then published. Caller holds the repo lock.
fn commit_files_in_ops(project: &Path, edit: &impl Fn(&str, &str, &str) -> Result<FileEdit, String>) -> Result<String, String> {
    let ops = ops_worktree(project)?;
    let hooks = check_hook_dir(project)?;
    for _ in 0..3 {
        let old = git(project, &["rev-parse", "refs/heads/main"])?;
        git(&ops, &["checkout", "--quiet", "--detach", &old])?;
        git(&ops, &["reset", "--quiet", "--hard", &old])?;
        let read = |name: &str| fs::read_to_string(ops.join(name)).map_err(|e| format!("{name}: {e}"));
        let (backlog, changelog) = (read("backlog.md")?, read("changelog.md").unwrap_or_default());
        let concept = read("concept.md").unwrap_or_default();
        let next = edit(&backlog, &changelog, &concept)?;
        let mut files = vec!["backlog.md"];
        fs::write(ops.join("backlog.md"), &next.backlog).map_err(|e| e.to_string())?;
        if let Some(c) = &next.changelog {
            fs::write(ops.join("changelog.md"), c).map_err(|e| e.to_string())?;
            files.push("changelog.md");
        }
        if let Some(c) = &next.concept {
            fs::write(ops.join("concept.md"), c).map_err(|e| e.to_string())?;
            files.push("concept.md");
        }
        let mut add = vec!["add", "--"];
        add.extend(files.iter().copied());
        git(&ops, &add)?;
        let hooks_arg = hooks.as_ref().map(|h| format!("core.hooksPath={}", h.display()));
        let mut args: Vec<&str> = Vec::new();
        if let Some(h) = &hooks_arg {
            args.extend(["-c", h.as_str()]);
        }
        args.extend(["commit", "--quiet", "-m", next.message.as_str()]);
        if let Err(e) = git(&ops, &args) {
            let _ = git(&ops, &["reset", "--quiet", "--hard", &old]);
            return Err(e);
        }
        let commit = git(&ops, &["rev-parse", "HEAD"])?;
        match publish(project, &old, &commit) {
            Ok(()) => return Ok(next.message),
            Err(PublishError::Moved) => continue,
            Err(PublishError::Blocked(m)) => return Err(format!("your folder blocks the backlog update: {m}")),
            Err(PublishError::Other(m)) => return Err(m),
        }
    }
    Err("main kept moving; the backlog was not updated".into())
}

/// Builds the one run-log record of a run: the fields as the run learns them,
/// and the time spent in each phase. Written exactly once, even on a panic.
struct Recorder {
    home: PathBuf,
    rec: runlog::RunRecord,
    phase: Option<(String, Instant)>,
    written: bool,
}

impl Recorder {
    /// Start timing `phase`; the one before it stops. The same phase twice in a row keeps counting.
    fn enter(&mut self, phase: &str) {
        if self.phase.as_ref().is_some_and(|(p, _)| p == phase) {
            return;
        }
        self.close();
        self.phase = Some((phase.to_string(), Instant::now()));
    }

    /// Add the open phase's time to the total and stop it.
    fn close(&mut self) {
        if let Some((name, since)) = self.phase.take() {
            *self.rec.phase_ms.entry(name).or_insert(0) += since.elapsed().as_millis() as u64;
        }
    }

    /// Park the item (see `to_needs_input`), then log the ask with its cause.
    fn needs_input(&self, r: &ItemRun, p: &Paths, question: &str, cause: &'static str, options: &[String], reason: &'static str) -> Result<(Outcome, &'static str), String> {
        let outcome = to_needs_input(r.project, p, r.id, question)?;
        if let Outcome::NeedsInput { question } = &outcome {
            let ask = asks::Ask {
                v: runlog::V,
                project: self.rec.project.clone(),
                at: runlog::now(),
                item: r.id.to_string(),
                cause: cause.to_string(),
                question: question.clone(),
                options: options.to_vec(),
                run_id: Some(self.rec.run_id.clone()),
                model: Some(r.model.clone()),
                backfilled: false,
            };
            asks::append(&self.home, &asks::AskLine::Ask(ask));
        }
        Ok((outcome, reason))
    }

    fn write(&mut self) {
        if !self.written {
            self.written = true;
            self.rec.at = runlog::now();
            runlog::append(&self.home, &runlog::Entry::Run(self.rec.clone()));
        }
    }
}

impl Drop for Recorder {
    /// A panic skipped the normal end: the run still gets its line.
    fn drop(&mut self) {
        if !self.written {
            self.close();
            self.rec.outcome = "error".into();
            self.rec.reason = "crash".into();
            self.rec.detail = "panicked".into();
            self.write();
        }
    }
}

/// Phase change and progress for the UI, in one call.
fn say(r: &mut ItemRun, rec: &mut Recorder, phase: &str, detail: &str) {
    rec.enter(phase);
    (r.progress)(phase, detail);
}

/// Files, insertions and deletions from `git diff --shortstat`
/// ("2 files changed, 3 insertions(+), 1 deletion(-)"); a missing part is 0.
fn parse_shortstat(out: &str) -> (u32, u32, u32) {
    let (mut files, mut ins, mut del) = (0, 0, 0);
    for part in out.split(',') {
        let n = part.split_whitespace().next().and_then(|n| n.parse::<u32>().ok()).unwrap_or(0);
        if part.contains("file") {
            files = n;
        } else if part.contains("insertion") {
            ins = n;
        } else if part.contains("deletion") {
            del = n;
        }
    }
    (files, ins, del)
}

/// What the item's worktree holds beyond `main`: (files, insertions, deletions).
fn work_size(worktree: &Path) -> Option<(u32, u32, u32)> {
    git(worktree, &["add", "-A"]).ok()?;
    let base = git(worktree, &["merge-base", "main", "HEAD"]).ok()?;
    let out = git(worktree, &["diff", "--cached", "--shortstat", &base]).ok()?;
    Some(parse_shortstat(&out))
}

/// Run one backlog item, end to end. One line goes to the run log whatever happens.
pub fn run_item(r: &mut ItemRun) -> Result<Outcome, String> {
    let rec = runlog::RunRecord {
        v: runlog::V,
        project: project_name(r.project),
        item: r.id.to_string(),
        run_id: new_run_id(),
        started_at: runlog::now(),
        attempt: r.attempt,
        model: r.model.clone(),
        effort: r.effort.clone(),
        usage_start: (r.usage_pct)(),
        ..Default::default()
    };
    let mut rec = Recorder { home: r.settings.home.clone(), rec, phase: None, written: false };
    let result = run_item_inner(r, &mut rec);
    rec.close();
    rec.rec.usage_end = (r.usage_pct)();
    match &result {
        Ok((outcome, reason)) => {
            rec.rec.reason = reason.to_string();
            let (name, detail) = match outcome {
                Outcome::Done { commit, .. } => {
                    rec.rec.commit = Some(commit.clone());
                    ("done", String::new())
                }
                Outcome::NeedsInput { question } => ("needs_input", question.clone()),
                Outcome::Interrupted { reason, .. } => ("interrupted", reason.clone()),
                Outcome::Blocked { message } => ("blocked", message.clone()),
            };
            rec.rec.outcome = name.into();
            rec.rec.detail = runlog::truncate(&detail, 500);
        }
        Err(e) => {
            rec.rec.outcome = "error".into();
            rec.rec.reason = if (r.stop)() { "stopped" } else { "crash" }.into();
            rec.rec.detail = runlog::truncate(e, 500);
        }
    }
    rec.write();
    result.map(|(outcome, _)| outcome)
}

/// The run itself; each return carries its reason code for the run log.
fn run_item_inner(r: &mut ItemRun, rec: &mut Recorder) -> Result<(Outcome, &'static str), String> {
    let s = r.settings;
    let project = r.project;
    let id = r.id;
    let run_id = rec.rec.run_id.clone();
    let p = paths(s, project, id, &run_id);
    fs::create_dir_all(&p.run_dir).map_err(|e| e.to_string())?;

    let verify = verify_command(project).ok_or("AGENTS.md on main has no `Verify:` line")?;
    say(r, rec, "sync", "");
    sync_from_origin(project)?;
    let main_src = main_backlog(project)?;
    let item = bookkeeping::find_item(&main_src, id).ok_or(format!("{id} is not in backlog.md on main"))?;
    rec.rec.item_type = item.item_type.clone();

    say(r, rec, "worktree", &p.worktree.to_string_lossy());
    ensure_worktree(project, &p)?;
    let install_log = p.run_dir.join("install.log");
    if let Some(cmd) = install_command(&p.worktree) {
        say(r, rec, "install", cmd);
        if let Err(e) = sh_logged(s, &p.worktree, cmd, &install_log, s.install_timeout) {
            return rec.needs_input(r, &p, &format!("Install failed: {e}. {}", tail(&install_log, 5)), "install_failed", &[], "install_failed");
        }
    }

    let base_prompt = prompt_for(&item, &verify, r.attempt, &earlier_work(&p.worktree));
    let _ = fs::write(p.run_dir.join("prompt.md"), &base_prompt);
    let summary_of = |v: &Verdict| {
        let s = v.summary.trim().replace('\n', " ");
        if s.is_empty() { item.text.clone() } else { s }
    };

    // Build, then up to three rounds of fixes for what the check or Verify says.
    let mut failure: Option<String> = None;
    let mut fix_round = 0;
    loop {
        let prompt = match &failure {
            None => base_prompt.clone(),
            Some(f) => {
                let again = prompt_for(&item, &verify, 1, "");
                let prompt = format!(
                    "{again}\nYour earlier work is already on this branch:\n{}\nIt did not pass. Fix this, and change nothing else (fix round {fix_round} of {MAX_FIX_ROUNDS}):\n{f}\n",
                    earlier_work(&p.worktree)
                );
                let _ = fs::write(p.run_dir.join(format!("prompt-fix{fix_round}.md")), &prompt);
                prompt
            }
        };
        say(r, rec, "agent", if fix_round == 0 { "" } else { "fixing" });
        let events = if fix_round == 0 { "events.ndjson".to_string() } else { format!("events-fix{fix_round}.ndjson") };
        let result = run_agent(s, &p.worktree, &prompt, &p.run_dir.join(events), r.stop, r.usage, &mut *r.progress);
        let result = match result {
            Ok(res) => res,
            Err(why) => {
                park(project, &p, id);
                let reason = if why == "stopped" { "stopped" } else { "crash" };
                return Ok((Outcome::Interrupted { reason: why, limited: false, resets_at: None }, reason));
            }
        };
        let st = &result.stats;
        let record = &mut rec.rec;
        record.agent_model = st.model.clone().or(record.agent_model.take());
        record.cost_usd = match (record.cost_usd, st.cost_usd) {
            (Some(a), Some(b)) => Some(a + b),
            (a, b) => a.or(b),
        };
        let sum = |a: Option<u64>, b: Option<u64>| match (a, b) {
            (Some(a), Some(b)) => Some(a + b),
            (a, b) => a.or(b),
        };
        record.turns = match (record.turns, st.turns) {
            (Some(a), Some(b)) => Some(a + b),
            (a, b) => a.or(b),
        };
        record.input_tokens = sum(record.input_tokens, st.input_tokens);
        record.output_tokens = sum(record.output_tokens, st.output_tokens);
        record.cache_read_tokens = sum(record.cache_read_tokens, st.cache_read_tokens);
        record.cache_creation_tokens = sum(record.cache_creation_tokens, st.cache_creation_tokens);
        record.tool_calls += st.tool_calls;
        record.denied += st.denied;
        if let Some((files, ins, del)) = work_size(&p.worktree) {
            (record.files_changed, record.insertions, record.deletions) = (Some(files), Some(ins), Some(del));
        }
        let _ = fs::write(p.run_dir.join("verdict.json"), serde_json::to_string_pretty(&result.verdict).unwrap_or_default());
        if result.limited {
            park(project, &p, id);
            return Ok((Outcome::Interrupted { reason: "usage limit".into(), limited: true, resets_at: result.resets_at }, "usage_limit"));
        }
        let verdict = match (result.verdict, result.problem) {
            (Some(v), _) => v,
            (None, problem) => {
                let why = problem.unwrap_or_else(|| "run ended without a verdict".into());
                if fix_round == 0 && r.attempt < 2 {
                    park(project, &p, id);
                    return Ok((Outcome::Interrupted { reason: why, limited: false, resets_at: None }, "no_verdict"));
                }
                let lead = if fix_round == 0 { "The run failed twice".to_string() } else { format!("The run failed in fix round {fix_round}") };
                return rec.needs_input(r, &p, &format!("{lead}: {why}"), "crash", &[], "no_verdict");
            }
        };
        rec.rec.verdict = Some(verdict.status.clone());
        match verdict.status.as_str() {
            "done" => {}
            "needs_input" => {
                let mut q = verdict.question.clone();
                if !verdict.options.is_empty() {
                    q.push_str(&format!(" Options: {}.", verdict.options.join(" / ")));
                }
                let cause = if asks::cause_from_question(&q) == "env_blocked" { "env_blocked" } else { "agent_question" };
                return rec.needs_input(r, &p, &q, cause, &verdict.options, "agent_asked");
            }
            _ => {
                let why = if verdict.question.is_empty() { verdict.summary.clone() } else { verdict.question.clone() };
                return rec.needs_input(r, &p, &format!("The agent could not finish: {why}"), "crash", &[], "agent_asked");
            }
        }

        // ---- the agent says done: build the one commit that lands ----
        // One item at a time per project, so the tail never races another one.
        let land = project_mutex("land", project);
        let _landing = land.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        match land_item(r, rec, &p, &item, &summary_of(&verdict), &verify)? {
            Landing::Done(out) => return Ok(out),
            Landing::Fix { why, question } => {
                if fix_round >= MAX_FIX_ROUNDS {
                    return rec.needs_input(r, &p, &question, "verify_failed", &[], "verify_failed");
                }
                fix_round += 1;
                failure = Some(why);
            }
        }
    }
}

/// Fix rounds the agent gets for what the check or Verify reports (develop process, section 6).
const MAX_FIX_ROUNDS: u32 = 3;

/// How one landing attempt ended.
enum Landing {
    Done((Outcome, &'static str)),
    /// The check or Verify refused: `why` goes to the agent, `question` to Amit once the rounds are used.
    Fix { why: String, question: String },
}

/// The changelog line of a landed item: `- **T9** `bug` Title: One sentence.`
fn changelog_line(item: &bookkeeping::Item, summary: &str) -> String {
    let title = item.text.trim().trim_end_matches('.');
    let said = summary.lines().next().unwrap_or("").trim().trim_end_matches(['.', '!', '?', ' ']);
    let said = if said.is_empty() { title } else { said };
    let ty = item.item_type.as_deref().map(|t| format!(" `{t}`")).unwrap_or_default();
    format!("- **{}**{ty} {title}: {said}.", item.id)
}

/// The subject of the one commit that lands an item: `T9 bug: Title`.
fn landing_subject(item: &bookkeeping::Item) -> String {
    let title = item.text.trim().trim_end_matches('.');
    match item.item_type.as_deref() {
        Some(t) => format!("{} {t}: {title}", item.id),
        None => format!("{}: {title}", item.id),
    }
}

/// The agent said done. Commit its work, rebase onto `main`, fold the item's
/// removal from `backlog.md` and its changelog line into ONE commit that runs
/// the check as its pre-commit hook, run Verify on that tree, publish to
/// `main`, push, and delete the item's branch.
fn land_item(
    r: &mut ItemRun,
    rec: &mut Recorder,
    p: &Paths,
    item: &bookkeeping::Item,
    summary: &str,
    verify: &str,
) -> Result<Landing, String> {
    let (s, project, id) = (r.settings, r.project, r.id);
    say(r, rec, "commit", "");
    commit_all(&p.worktree, &format!("{id}: work (Baton)"))?;
    let ident = commit_identity(project);
    let hooks = check_hook_dir(project)?;
    let hooks_arg = hooks.as_ref().map(|h| format!("core.hooksPath={}", h.display()));
    let install_log = p.run_dir.join("install.log");
    let mut installed_at = git(&p.worktree, &["rev-parse", "HEAD"])?;

    for round in 0..3 {
        rec.rec.rebase_rounds = round + 1;
        let main = git(project, &["rev-parse", "refs/heads/main"])?;
        let base = git(&p.worktree, &["merge-base", "main", "HEAD"])?;
        let head = git(&p.worktree, &["rev-parse", "HEAD"])?;
        if base == head {
            return rec.needs_input(r, p, "The agent said done but changed nothing.", "no_change", &[], "no_change").map(Landing::Done);
        }
        // Squash the work onto the merge base, then rebase onto current main.
        git(&p.worktree, &["reset", "--quiet", "--soft", &base])?;
        let mut args: Vec<&str> = ident.iter().map(String::as_str).collect();
        let wip = format!("{id}: work (Baton)");
        args.extend(["commit", "--quiet", "-m", &wip]);
        git(&p.worktree, &args)?;
        say(r, rec, "rebase", "");
        if git(&p.worktree, &["rebase", "--quiet", &main]).is_err() {
            let _ = git(&p.worktree, &["rebase", "--abort"]);
            return rec.needs_input(r, p, "The work conflicts with newer changes on main.", "conflict", &[], "conflict").map(Landing::Done);
        }
        let work = git(&p.worktree, &["rev-parse", "HEAD"])?;

        // The one commit: the work, the item out of backlog.md, its line in changelog.md.
        say(r, rec, "bookkeeping", "");
        git(&p.worktree, &["reset", "--quiet", "--soft", "HEAD~1"])?;
        let backlog_path = p.worktree.join("backlog.md");
        let backlog = fs::read_to_string(&backlog_path).map_err(|e| e.to_string())?;
        // The last item of a milestone closes it: heading, version and changelog in this same commit.
        let milestone = bookkeeping::finished_milestone(&backlog, id);
        let backlog = bookkeeping::remove_item(&backlog, id)?;
        let backlog = match &milestone {
            Some(m) => bookkeeping::remove_milestone(&backlog, m),
            None => backlog,
        };
        fs::write(&backlog_path, &backlog).map_err(|e| e.to_string())?;
        let concept_path = p.worktree.join("concept.md");
        let concept = fs::read_to_string(&concept_path).ok();
        let release = milestone.as_ref().and_then(|_| bookkeeping::version_after(milestone.as_deref()?, &bookkeeping::header_field(concept.as_deref()?, "version")?));
        let changelog_path = p.worktree.join("changelog.md");
        if let Ok(log) = fs::read_to_string(&changelog_path) {
            let mut log = bookkeeping::add_changelog_line(&log, &changelog_line(item, summary));
            if let Some(v) = &release {
                log = bookkeeping::release_changelog(&log, v, &today());
            }
            fs::write(&changelog_path, log).map_err(|e| e.to_string())?;
        }
        if let (Some(v), Some(c)) = (&release, concept) {
            fs::write(&concept_path, bookkeeping::set_header_field(&c, "version", v)).map_err(|e| e.to_string())?;
            bump_manifests(&p.worktree, &format!("{v}.0"));
        }
        git(&p.worktree, &["add", "-A"])?;
        // The guard, on what would land.
        let names = git(&p.worktree, &["diff", "--cached", "--name-status", "main"])?;
        let changed: Vec<(String, String)> = names
            .lines()
            .filter_map(|l| {
                let mut parts = l.split('\t');
                Some((parts.next()?.to_string(), parts.last()?.to_string()))
            })
            .collect();
        let pkg = git(&p.worktree, &["diff", "--cached", "-U1000", "main", "--", "package.json"]).unwrap_or_default();
        if let Some(why) = guard(&changed, &pkg) {
            return rec.needs_input(r, p, &format!("{why}. Merge it by hand if that is intended."), "guard", &[], "guard").map(Landing::Done);
        }
        let mut args: Vec<&str> = Vec::new();
        if let Some(h) = &hooks_arg {
            args.extend(["-c", h.as_str()]);
        }
        args.extend(ident.iter().map(String::as_str));
        let subject = landing_subject(item);
        args.extend(["commit", "--quiet", "-m", &subject]);
        if let Err(e) = git(&p.worktree, &args) {
            // The check refused: nothing was committed. Back to the work commit.
            git(&p.worktree, &["reset", "--quiet", "--hard", &work])?;
            return Ok(Landing::Fix { why: format!("The check refused the commit:\n{e}"), question: format!("The check refused the commit: {}", e.replace('\n', " ⏎ ")) });
        }

        // Verify the exact tree that lands.
        let lock_changed = git(&p.worktree, &["diff", "--name-only", &installed_at, "HEAD"])
            .map(|d| d.lines().any(|f| LOCKFILES.contains(&f)))
            .unwrap_or(true);
        if lock_changed {
            if let Some(cmd) = install_command(&p.worktree) {
                say(r, rec, "install", cmd);
                if let Err(e) = sh_logged(s, &p.worktree, cmd, &install_log, s.install_timeout) {
                    return rec.needs_input(r, p, &format!("Install failed: {e}"), "install_failed", &[], "install_failed").map(Landing::Done);
                }
            }
        }
        installed_at = git(&p.worktree, &["rev-parse", "HEAD"])?;
        say(r, rec, "verify", verify);
        let verify_log = p.run_dir.join("verify.log");
        let _ = fs::remove_file(&verify_log);
        if let Err(e) = sh_logged(s, &p.worktree, verify, &verify_log, s.verify_timeout) {
            let out = tail(&verify_log, 40);
            git(&p.worktree, &["reset", "--quiet", "--hard", &work])?;
            return Ok(Landing::Fix {
                why: format!("`{verify}` failed ({e}). Its last lines:\n{out}"),
                question: format!("Verify failed ({e}): {}", tail(&verify_log, 8).replace('\n', " ⏎ ")),
            });
        }

        // Publish under the lock.
        say(r, rec, "publish", "");
        let commit = git(&p.worktree, &["rev-parse", "HEAD"])?;
        let published = with_repo_lock(project, || Ok(publish(project, &main, &commit)))?;
        match published {
            Ok(()) => {
                say(r, rec, "push", "");
                if let Some(v) = &release {
                    tag_release(project, v, &commit);
                }
                let (pushed, push_error) = match push(project) {
                    Ok(pushed) => (pushed, None),
                    Err(e) => (false, Some(e)),
                };
                if pushed {
                    delete_remote_branch(project, &p.branch);
                }
                remove_worktree(project, p, true);
                return Ok(Landing::Done((Outcome::Done { commit, pushed, push_error }, "done")));
            }
            Err(PublishError::Moved) => {
                say(r, rec, "rebase", &format!("main moved, round {}", round + 2));
                // Drop the landing commit so the next round redoes it on the new main.
                git(&p.worktree, &["reset", "--quiet", "--hard", &work])?;
                continue;
            }
            Err(PublishError::Blocked(m)) => {
                // Keep the worktree and branch: the commit is ready and waits.
                return Ok(Landing::Done((Outcome::Blocked { message: format!("Merged work is waiting: {m}") }, "blocked")));
            }
            Err(PublishError::Other(m)) => return Err(m),
        }
    }
    rec.needs_input(r, p, "main kept moving while this was being merged.", "main_moved", &[], "main_moved").map(Landing::Done)
}

/// Delete `item/<ID>` on origin, when it is there. Best effort.
fn delete_remote_branch(project: &Path, branch: &str) {
    if !has_origin(project) {
        return;
    }
    let _ = with_repo_lock(project, || {
        let _ = git(project, &["fetch", "--quiet", "--prune", "origin"]);
        if git_ok(project, &["rev-parse", "--verify", "--quiet", &format!("refs/remotes/origin/{branch}")]) {
            git(project, &["push", "--quiet", "origin", "--delete", branch])?;
        }
        Ok(())
    });
}

/// Retry publishing a commit that was blocked by the user's folder.
pub fn retry_blocked(project: &Path, id: &str) -> Result<Outcome, String> {
    let p = item_paths(project, id);
    let commit = git(project, &["rev-parse", &format!("refs/heads/{}", p.branch)])?;
    let main = git(project, &["rev-parse", "refs/heads/main"])?;
    if !git_ok(project, &["merge-base", "--is-ancestor", &main, &commit]) {
        requeue_blocked(project, id)?;
        return Err("main moved; run the item again".into());
    }
    match with_repo_lock(project, || Ok(publish(project, &main, &commit)))? {
        Ok(()) => {
            let (pushed, push_error) = match push(project) {
                Ok(p) => (p, None),
                Err(e) => (false, Some(e)),
            };
            if pushed {
                delete_remote_branch(project, &p.branch);
            }
            remove_worktree(project, &p, true);
            Ok(Outcome::Done { commit, pushed, push_error })
        }
        Err(PublishError::Blocked(m)) => Ok(Outcome::Blocked { message: format!("Merged work is waiting: {m}") }),
        Err(PublishError::Moved) => {
            requeue_blocked(project, id)?;
            Err("main moved; run the item again".into())
        }
        Err(PublishError::Other(m)) => Err(m),
    }
}

/// Blocked work that can no longer land as built (main moved, or another item
/// is already the one waiting): take the item's removal and changelog line back
/// out of the landing commit and park the work, so the item runs again from
/// Open instead of carrying a stale changelog line.
pub fn requeue_blocked(project: &Path, id: &str) -> Result<(), String> {
    let p = item_paths(project, id);
    let tip = format!("refs/heads/{}", p.branch);
    let subject = git(project, &["log", "-1", "--format=%s", &tip])?;
    if !subject.ends_with("(Baton)") {
        // The landing commit: back to work-in-progress, with the two files as `main` has them.
        ensure_worktree(project, &p)?;
        git(&p.worktree, &["reset", "--quiet", "--soft", "HEAD~1"])?;
        git(&p.worktree, &["checkout", "--quiet", "HEAD", "--", "backlog.md", "changelog.md"])?;
        commit_all(&p.worktree, &format!("{id}: work (Baton)"))?;
    }
    park(project, &p, id);
    Ok(())
}

/// backlog.md as it is on `main`, byte for byte.
pub fn main_backlog(project: &Path) -> Result<String, String> {
    let out = Command::new("git")
        .arg("-C")
        .arg(project)
        .args(["show", "main:backlog.md"])
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(format!("backlog.md on main: {}", String::from_utf8_lossy(&out.stderr).trim()));
    }
    String::from_utf8(out.stdout).map_err(|e| e.to_string())
}

/// After a crash or quit mid-item: keep the work on its branch, drop the
/// worktree. The card is still in Open, so the next Start picks it up.
pub fn cleanup_after_crash(project: &Path, id: &str) -> Result<(), String> {
    let p = item_paths(project, id);
    if p.worktree.exists() {
        let _ = git(&p.worktree, &["rebase", "--abort"]);
        let _ = commit_all(&p.worktree, &format!("{id}: work in progress (Baton)"));
    }
    let done = landed(project, id);
    remove_worktree(project, &p, done);
    Ok(())
}

/// Whether `main` already has the commit that landed this item (recovery):
/// a subject that starts with its ID, as `T9 bug: Title` does.
pub fn landed(project: &Path, id: &str) -> bool {
    git(project, &["log", "main", "-n", "200", "--format=%s"])
        .map(|out| {
            out.lines().any(|l| {
                let first = l.split(|c: char| c == ' ' || c == ':').next().unwrap_or("");
                first.eq_ignore_ascii_case(id)
            })
        })
        .unwrap_or(false)
}

#[cfg(test)]
mod tests;
