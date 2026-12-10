//! Baton's native side: find develop projects, read a project's board files,
//! write `backlog.md` atomically, and tell the window when the files change.

mod backfill;
mod backlog_ops;
mod bookkeeping;
mod created;
mod proposals;
mod ratings;
mod ship;
mod stats;
pub mod asks;
pub mod manager;
pub mod runner;
pub mod runlog;

use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager as _, State};

use manager::{Config, Manager, Snapshot};

const BOARD_FILES: [&str; 3] = ["backlog.md", "changelog.md", "concept.md"];

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub name: String,
    pub folder: String,
    pub path: String,
    pub version: Option<String>,
    /// The GitHub repo from the concept.md header.
    pub repo: Option<String>,
    /// Commits on `main`, read live; None when not a git folder.
    pub build: Option<u64>,
    /// When `origin/main` last moved here (a push, or a fetch of one), unix seconds.
    pub pushed: Option<i64>,
    /// The checked-out branch; None when detached or not a git folder.
    pub branch: Option<String>,
    /// `backlog.md`'s modified time, unix seconds; None when the file is missing.
    pub backlog_changed: Option<i64>,
    /// Listed because the user added it by hand, not found by the scan.
    pub added: bool,
}

/// The checked-out branch of a git folder; None when detached or not a git folder.
pub fn current_branch(dir: &Path) -> Option<String> {
    std::process::Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(["symbolic-ref", "-q", "--short", "HEAD"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
}

/// `backlog.md`'s modified time in unix seconds.
pub fn backlog_mtime(dir: &Path) -> Option<i64> {
    let t = fs::metadata(dir.join("backlog.md")).ok()?.modified().ok()?;
    Some(t.duration_since(std::time::UNIX_EPOCH).ok()?.as_secs() as i64)
}

/// Baton's own project list edits: `<home>/projects.json`.
#[derive(serde::Serialize, serde::Deserialize, Default, Debug, PartialEq, Clone)]
#[serde(default)]
pub struct ProjectList {
    pub added: Vec<String>,
    pub hidden: Vec<String>,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct HiddenProject {
    pub name: String,
    pub path: String,
}

fn list_file(home: &Path) -> PathBuf {
    home.join("projects.json")
}

/// Tolerant: a missing or broken file is an empty list.
pub fn read_list(home: &Path) -> ProjectList {
    fs::read_to_string(list_file(home)).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

fn write_list(home: &Path, list: &ProjectList) -> Result<(), String> {
    let path = list_file(home);
    fs::create_dir_all(home).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    let text = serde_json::to_string_pretty(list).map_err(|e| e.to_string())?;
    fs::write(&tmp, text).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })
}

/// A path without a trailing slash, so `/a/b/` and `/a/b` compare equal.
fn norm(path: &str) -> String {
    let t = path.trim_end_matches('/');
    if t.is_empty() { path.to_string() } else { t.to_string() }
}

fn folder_name(path: &str) -> String {
    Path::new(path).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| path.to_string())
}

/// List a folder that holds a `backlog.md`, un-hiding it if needed.
pub fn add_project_to(home: &Path, root: &Path, path: &str) -> Result<(), String> {
    let path = norm(path);
    if !Path::new(&path).join("backlog.md").is_file() {
        return Err(format!("No backlog.md in {}", folder_name(&path)));
    }
    let mut list = read_list(home);
    list.hidden.retain(|h| norm(h) != path);
    let scanned = find_projects(root).unwrap_or_default().iter().any(|p| norm(&p.path) == path);
    if !scanned && !list.added.iter().any(|a| norm(a) == path) {
        list.added.push(path);
    }
    write_list(home, &list)
}

/// Forget an added project, or hide a scanned one. Never touches the project's files.
pub fn remove_project_from(home: &Path, path: &str) -> Result<(), String> {
    let path = norm(path);
    let mut list = read_list(home);
    if list.added.iter().any(|a| norm(a) == path) {
        list.added.retain(|a| norm(a) != path);
    } else if !list.hidden.iter().any(|h| norm(h) == path) {
        list.hidden.push(path);
    }
    write_list(home, &list)
}

pub fn restore_project_in(home: &Path, path: &str) -> Result<(), String> {
    let path = norm(path);
    let mut list = read_list(home);
    list.hidden.retain(|h| norm(h) != path);
    write_list(home, &list)
}

pub fn hidden_in(home: &Path) -> Vec<HiddenProject> {
    read_list(home)
        .hidden
        .into_iter()
        .filter(|h| Path::new(h).is_dir())
        .map(|h| {
            let name = fs::read_to_string(Path::new(&h).join("concept.md"))
                .ok()
                .and_then(|c| header_field(&c, "name"))
                .filter(|n| !n.is_empty())
                .unwrap_or_else(|| folder_name(&h));
            HiddenProject { name, path: h }
        })
        .collect()
}

/// The scan of `root`, plus added folders, minus hidden ones; A to Z.
pub fn find_projects_with_list(root: &Path, home: &Path) -> Result<Vec<Project>, String> {
    let list = read_list(home);
    let mut out = find_projects(root)?;
    for a in &list.added {
        let dir = Path::new(a);
        if !dir.join("backlog.md").is_file() || out.iter().any(|p| norm(&p.path) == norm(a)) {
            continue;
        }
        let concept = fs::read_to_string(dir.join("concept.md")).unwrap_or_default();
        let field = |k: &str| header_field(&concept, k).filter(|v| !v.is_empty());
        let folder = folder_name(a);
        out.push(Project {
            name: field("name").unwrap_or(folder.clone()),
            folder,
            path: a.clone(),
            version: field("version"),
            repo: field("repo"),
            build: build_count(dir),
            pushed: last_pushed(dir),
            branch: current_branch(dir),
            backlog_changed: backlog_mtime(dir),
            added: true,
        });
    }
    out.retain(|p| !list.hidden.iter().any(|h| norm(h) == norm(&p.path)));
    out.sort_by_key(|p| p.name.to_lowercase());
    Ok(out)
}

/// When `origin/main` last moved: its reflog's newest time, else the time of
/// the commit it points at. None when there is no remote `main`.
pub fn last_pushed(project: &Path) -> Option<i64> {
    let git = |args: &[&str]| {
        std::process::Command::new("git")
            .arg("-C")
            .arg(project)
            .args(args)
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
    };
    git(&["reflog", "show", "--date=unix", "-n1", "--format=%gd", "refs/remotes/origin/main"])
        .and_then(|r| r.rsplit_once("@{")?.1.strip_suffix('}')?.parse().ok())
        .or_else(|| git(&["log", "-1", "--format=%ct", "refs/remotes/origin/main"])?.parse().ok())
}

#[derive(Serialize)]
pub struct BoardFiles {
    backlog: Option<String>,
    changelog: Option<String>,
    /// The checked-out branch; None when detached or not a git folder.
    branch: Option<String>,
    /// Commits on `main`: the live build number; None when not a git folder.
    build: Option<u64>,
}

/// `git rev-list --count main`, read live; never stored in a file.
pub fn build_count(dir: &Path) -> Option<u64> {
    let o = std::process::Command::new("git").arg("-C").arg(dir).args(["rev-list", "--count", "main"]).output().ok()?;
    if !o.status.success() {
        return None;
    }
    String::from_utf8_lossy(&o.stdout).trim().parse().ok()
}

#[derive(Default)]
struct WatchState(Mutex<Option<RecommendedWatcher>>);

/// `BATON_PROJECTS_ROOT` if set (tests and fixtures), else ~/Personal/Projects/Develop.
#[tauri::command]
fn projects_root() -> String {
    if let Ok(root) = std::env::var("BATON_PROJECTS_ROOT") {
        if !root.is_empty() {
            return root;
        }
    }
    let home = std::env::var("HOME").unwrap_or_default();
    format!("{home}/Personal/Projects/Develop")
}

/// The value of `key:` in the YAML header of a concept.md, if any.
pub fn header_field(text: &str, key: &str) -> Option<String> {
    let mut lines = text.lines();
    if lines.next()?.trim() != "---" {
        return None;
    }
    for line in lines {
        if line.trim() == "---" {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            if k.trim() == key {
                let v = v.trim();
                let v = v.strip_prefix('"').and_then(|x| x.strip_suffix('"')).unwrap_or(v);
                return Some(v.to_string());
            }
        }
    }
    None
}

/// The six files every project in Develop holds.
const PROJECT_FILES: [&str; 6] = ["concept.md", "backlog.md", "changelog.md", "AGENTS.md", "CLAUDE.md", "README.md"];

/// Direct subfolders of `root` that hold all six project files.
/// Names starting with `_` or `.` are never projects.
pub fn find_projects(root: &Path) -> Result<Vec<Project>, String> {
    let entries = fs::read_dir(root).map_err(|e| format!("{}: {e}", root.display()))?;
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        let folder = entry.file_name().to_string_lossy().to_string();
        if !path.is_dir() || folder.starts_with('_') || folder.starts_with('.') {
            continue;
        }
        if !PROJECT_FILES.iter().all(|f| path.join(f).is_file()) {
            continue;
        }
        let concept = fs::read_to_string(path.join("concept.md")).unwrap_or_default();
        let name = header_field(&concept, "name").filter(|n| !n.is_empty()).unwrap_or(folder.clone());
        let field = |k: &str| header_field(&concept, k).filter(|v| !v.is_empty());
        out.push(Project {
            name,
            folder,
            path: path.to_string_lossy().to_string(),
            version: field("version"),
            repo: field("repo"),
            build: build_count(&path),
            pushed: last_pushed(&path),
            branch: current_branch(&path),
            backlog_changed: backlog_mtime(&path),
            added: false,
        });
    }
    out.sort_by_key(|p| p.name.to_lowercase());
    Ok(out)
}

#[tauri::command]
fn list_projects(root: String) -> Result<Vec<Project>, String> {
    find_projects_with_list(Path::new(&root), &manager::baton_home())
}

/// Rebuild the run and Needs input logs from past run folders and backlog history.
#[tauri::command]
async fn rebuild_history() -> Result<backfill::Summary, String> {
    let home = manager::baton_home();
    let projects = find_projects_with_list(Path::new(&projects_root()), &home)?;
    let paths: Vec<PathBuf> = projects.into_iter().map(|p| PathBuf::from(p.path)).collect();
    tauri::async_runtime::spawn_blocking(move || backfill::backfill(&home, &paths)).await.map_err(|e| e.to_string())
}

#[tauri::command]
fn add_project(path: String) -> Result<(), String> {
    add_project_to(&manager::baton_home(), Path::new(&projects_root()), &path)
}

#[tauri::command]
fn remove_project(m: State<Arc<Manager>>, path: String) -> Result<(), String> {
    if !matches!(m.mode_of(&path), manager::Mode::Stopped | manager::Mode::Blocked) {
        return Err("Stop the project first".into());
    }
    remove_project_from(&manager::baton_home(), &path)
}

#[tauri::command]
fn restore_project(path: String) -> Result<(), String> {
    restore_project_in(&manager::baton_home(), &path)
}

#[tauri::command]
fn hidden_projects() -> Vec<HiddenProject> {
    hidden_in(&manager::baton_home())
}

/// The native folder picker; None when cancelled.
#[tauri::command]
async fn pick_folder(app: AppHandle) -> Option<String> {
    use tauri_plugin_dialog::DialogExt;
    let picked = tauri::async_runtime::spawn_blocking(move || app.dialog().file().blocking_pick_folder())
        .await
        .ok()??;
    picked.into_path().ok().map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
fn read_board(dir: String) -> BoardFiles {
    let dir = PathBuf::from(dir);
    BoardFiles {
        backlog: fs::read_to_string(dir.join("backlog.md")).ok(),
        changelog: fs::read_to_string(dir.join("changelog.md")).ok(),
        branch: current_branch(&dir),
        build: build_count(&dir),
    }
}

/// Replace `path` with `content`, but only if it still holds `expected`.
/// Writes a temp file beside it, syncs it, then renames it over the original,
/// so a reader never sees half a file.
pub fn write_if_unchanged(path: &Path, expected: &str, content: &str) -> Result<(), String> {
    let current = fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))?;
    if current != expected {
        return Err("conflict: the file changed on disk".into());
    }
    let dir = path.parent().ok_or("no parent folder")?;
    let name = path.file_name().ok_or("no file name")?.to_string_lossy();
    let tmp = dir.join(format!(".{name}.baton-tmp"));
    let result = (|| -> std::io::Result<()> {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(content.as_bytes())?;
        f.sync_all()?;
        if let Ok(meta) = fs::metadata(path) {
            fs::set_permissions(&tmp, meta.permissions())?;
        }
        fs::rename(&tmp, path)
    })();
    if let Err(e) = result {
        let _ = fs::remove_file(&tmp);
        return Err(format!("{}: {e}", path.display()));
    }
    Ok(())
}

/// Save an edit of an item's own text (title, body, type) as one commit on
/// `main`, `message` being `Backlog: edit T12`, pushed at once.
#[tauri::command]
async fn write_backlog(dir: String, expected: String, content: String, message: String) -> Result<runner::Landed, String> {
    tauri::async_runtime::spawn_blocking(move || {
        runner::backlog_action(Path::new(&dir), |src, _| {
            if src == expected {
                Ok(runner::FileEdit { backlog: content.clone(), changelog: None, message: message.clone() })
            } else {
                Err("conflict: backlog.md changed on disk".into())
            }
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// An Inbox action (add, open, park, drop, answer): one `Backlog: <action> T12` commit, pushed.
#[tauri::command]
async fn board_action(dir: String, action: backlog_ops::Action) -> Result<runner::Landed, String> {
    tauri::async_runtime::spawn_blocking(move || backlog_ops::run(Path::new(&dir), &action))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn runner_snapshot(m: State<Arc<Manager>>, projects: Vec<String>) -> Snapshot {
    m.snapshot(&projects)
}

#[tauri::command]
fn runner_start(m: State<Arc<Manager>>, dir: String) -> Result<(), String> {
    m.inner().start(&dir)
}

#[tauri::command]
fn runner_pause(m: State<Arc<Manager>>, dir: String) {
    m.pause(&dir)
}

#[tauri::command]
fn runner_stop(m: State<Arc<Manager>>, dir: String) {
    m.stop_now(&dir)
}

#[tauri::command]
async fn runner_answer(m: State<'_, Arc<Manager>>, dir: String, id: String, answer: String) -> Result<runner::Landed, String> {
    let m = m.inner().clone();
    tauri::async_runtime::spawn_blocking(move || m.answer(&dir, &id, &answer)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn runner_set_config(m: State<Arc<Manager>>, config: Config) {
    m.set_config(config)
}

/// Ask Claude Code's `/usage` now (no model call); off the main thread.
#[tauri::command]
async fn runner_refresh_usage(m: State<'_, Arc<Manager>>) -> Result<(), String> {
    let m = m.inner().clone();
    tauri::async_runtime::spawn_blocking(move || m.poll_usage()).await.map_err(|e| e.to_string())?
}

/// Propose a model and effort per card with one tool-less model call; off the main thread.
#[tauri::command]
async fn suggest_models(m: State<'_, Arc<Manager>>, dir: String, prompt: String) -> Result<String, String> {
    let m = m.inner().clone();
    tauri::async_runtime::spawn_blocking(move || m.suggest_models(&dir, &prompt)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn card_models(m: State<Arc<Manager>>, dir: String) -> manager::CardModels {
    m.card_models(&dir)
}

/// Every rating of a project, by rating key.
#[tauri::command]
fn get_ratings(m: State<Arc<Manager>>, dir: String) -> ratings::Ratings {
    m.get_ratings(&dir)
}

/// Rates a Done item; `rating: null` removes the rating.
#[tauri::command]
fn set_rating(m: State<Arc<Manager>>, dir: String, key: String, rating: Option<ratings::RatingInput>) -> Result<(), String> {
    m.set_rating(&dir, &key, rating)
}

/// The numbers behind the Stats view. `dir` is a project path, or null for all projects;
/// `range` is `7d`, `30d`, `90d` or `all`.
#[tauri::command]
async fn stats(m: State<'_, Arc<Manager>>, dir: Option<String>, range: String) -> Result<stats::Stats, String> {
    let now = runlog::now();
    let since = stats::since_for(&range, now)?;
    let home = m.home().to_path_buf();
    let project = dir.and_then(|d| Path::new(&d).file_name().map(|n| n.to_string_lossy().to_string()));
    tauri::async_runtime::spawn_blocking(move || stats::stats(&home, project.as_deref(), since, now)).await.map_err(|e| e.to_string())
}

/// Model proposals from the run log: one project's (`dir`) or all projects' (`null`).
#[tauri::command]
async fn model_proposals(m: State<'_, Arc<Manager>>, dir: Option<String>) -> Result<Vec<proposals::Proposal>, String> {
    let m = m.inner().clone();
    let project = dir.and_then(|d| Path::new(&d).file_name().map(|n| n.to_string_lossy().to_string()));
    tauri::async_runtime::spawn_blocking(move || m.model_proposals(project.as_deref())).await.map_err(|e| e.to_string())
}

/// Accepts or rejects a proposal; the project is the proposal's own.
#[tauri::command]
fn decide_proposal(m: State<Arc<Manager>>, proposal: proposals::Proposal, accept: bool) -> Result<(), String> {
    m.decide_proposal(&proposal, accept)
}

/// The accepted model rules of a project.
#[tauri::command]
fn model_rules(m: State<Arc<Manager>>, dir: String) -> Vec<proposals::Accepted> {
    m.model_rules(&dir)
}

/// The finished run Baton should ask about next, if any.
#[tauri::command]
fn pending_rating(m: State<Arc<Manager>>, dir: String) -> Option<ratings::PendingRating> {
    m.pending_rating(&dir)
}

/// When each card was created: git history of backlog.md, overlaid by Baton's own records.
#[tauri::command]
async fn card_created(m: State<'_, Arc<Manager>>, dir: String) -> Result<created::Created, String> {
    let m = m.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut c = created::from_git(std::path::Path::new(&dir));
        c.extend(m.created_records(&dir));
        c
    })
    .await
    .map_err(|e| e.to_string())
}

/// Record creation times Baton knows exactly (a note added, a note triaged).
#[tauri::command]
fn record_created(m: State<Arc<Manager>>, dir: String, entries: std::collections::HashMap<String, i64>) {
    m.record_created(&dir, entries)
}

/// What each card looked like when it last changed, by card key.
#[tauri::command]
fn card_updated(m: State<Arc<Manager>>, dir: String) -> std::collections::HashMap<String, manager::Stamp> {
    m.card_updated(&dir)
}

/// Merge stamps (the given entry replaces the stored one) and forget `drop` keys.
#[tauri::command]
fn record_updated(m: State<Arc<Manager>>, dir: String, entries: std::collections::HashMap<String, manager::Stamp>, drop: Vec<String>) {
    m.record_updated(&dir, entries, &drop)
}

#[tauri::command]
fn runner_set_max_items(m: State<Arc<Manager>>, dir: String, max_items: usize) {
    m.set_max_items(&dir, max_items)
}

#[tauri::command]
fn set_card_model(m: State<Arc<Manager>>, dir: String, id: String, model: Option<String>, effort: Option<String>) -> Result<(), String> {
    m.set_card_model(&dir, &id, model, effort)
}

#[tauri::command]
fn set_card_models(m: State<Arc<Manager>>, dir: String, changes: Vec<manager::ModelChange>) -> Result<(), String> {
    m.set_card_models(&dir, &changes)
}

#[tauri::command]
fn open_path(path: String) -> Result<(), String> {
    std::process::Command::new("open").arg(path).status().map(|_| ()).map_err(|e| e.to_string())
}

/// Show a file or folder selected in Finder.
#[tauri::command]
fn reveal_path(path: String) -> Result<(), String> {
    std::process::Command::new("open").arg("-R").arg(path).status().map(|_| ()).map_err(|e| e.to_string())
}

/// Watch one project folder; emits `board-changed` when backlog.md,
/// changelog.md or concept.md changes. Replaces any earlier watch.
#[tauri::command]
fn watch_project(app: AppHandle, state: State<WatchState>, dir: String) -> Result<(), String> {
    let watched = dir.clone();
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(event) = res else { return };
        let touches_board = event.paths.iter().any(|p| {
            p.file_name().map(|n| BOARD_FILES.contains(&n.to_string_lossy().as_ref())).unwrap_or(false)
        });
        if touches_board {
            let _ = app.emit("board-changed", &watched);
            let by_hand = event.paths.iter().any(|p| {
                p.file_name().is_some_and(|n| n == "backlog.md" || n == "changelog.md")
            });
            if by_hand {
                if let Some(m) = app.try_state::<Arc<Manager>>() {
                    let m = m.inner().clone();
                    let dir = watched.clone();
                    std::thread::spawn(move || m.reconcile(&dir));
                }
            }
        }
    })
    .map_err(|e| e.to_string())?;
    watcher.watch(Path::new(&dir), RecursiveMode::NonRecursive).map_err(|e| e.to_string())?;
    *state.0.lock().unwrap() = Some(watcher);
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(WatchState::default())
        .setup(|app| {
            let handle = app.handle().clone();
            let home = manager::baton_home();
            let m = Manager::new(
                home.clone(),
                runner::login_path(),
                Box::new(move || {
                    let _ = handle.emit("runner-changed", ());
                }),
            );
            let root = projects_root();
            let paths: Vec<String> =
                find_projects_with_list(Path::new(&root), &home).unwrap_or_default().into_iter().map(|p| p.path).collect();
            m.recover(&paths);
            m.start_usage_poller();
            app.manage(m);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            projects_root,
            list_projects,
            rebuild_history,
            add_project,
            remove_project,
            restore_project,
            hidden_projects,
            pick_folder,
            card_updated,
            record_updated,
            runner_set_max_items,
            read_board,
            write_backlog,
            watch_project,
            runner_snapshot,
            runner_start,
            runner_pause,
            runner_stop,
            runner_answer,
            runner_set_config,
            runner_refresh_usage,
            board_action,
            suggest_models,
            card_models,
            get_ratings,
            set_rating,
            pending_rating,
            stats,
            model_proposals,
            decide_proposal,
            model_rules,
            card_created,
            record_created,
            set_card_model,
            set_card_models,
            open_path,
            reveal_path
        ])
        .run(tauri::generate_context!())
        .expect("error while running Baton");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_header_fields() {
        let text = "---\nname: Duet\nversion: 1.0\nrepo: https://github.com/o/duet\n---\n# Duet\nversion: 9\n";
        assert_eq!(header_field(text, "version").as_deref(), Some("1.0"));
        assert_eq!(header_field(text, "name").as_deref(), Some("Duet"));
        assert_eq!(header_field(text, "repo").as_deref(), Some("https://github.com/o/duet"));
        assert_eq!(header_field("# no header\nversion: 1.0", "version"), None);
        let quoted = "---\nname: \"Amit: review it\"\nversion:\n---\n";
        assert_eq!(header_field(quoted, "name").as_deref(), Some("Amit: review it"));
        assert_eq!(header_field(quoted, "version").as_deref(), Some(""));
    }

    fn mk_six(d: &Path, concept: &str) {
        fs::create_dir_all(d).unwrap();
        for f in PROJECT_FILES {
            fs::write(d.join(f), if f == "concept.md" { concept } else { "x\n" }).unwrap();
        }
    }

    #[test]
    fn finds_folders_with_all_six_files() {
        let root = tempfile::tempdir().unwrap();
        mk_six(&root.path().join("alpha"), "---\nname: Alpha\nversion: 1.0\nrepo: https://github.com/o/alpha\n---\n");
        mk_six(&root.path().join("_old"), "---\nname: Old\n---\n");
        mk_six(&root.path().join(".hidden"), "---\nname: Hidden\n---\n");
        // Five of six files: not a project.
        let partial = root.path().join("partial");
        mk_six(&partial, "---\nname: Partial\n---\n");
        fs::remove_file(partial.join("README.md")).unwrap();
        // A plain file and a folder with only a concept.md.
        fs::write(root.path().join("check.mjs"), "x").unwrap();
        fs::create_dir_all(root.path().join("lone")).unwrap();
        fs::write(root.path().join("lone/concept.md"), "---\nname: Lone\n---\n").unwrap();
        let found = find_projects(root.path()).unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].folder, "alpha");
        assert_eq!(found[0].name, "Alpha");
        assert_eq!(found[0].version.as_deref(), Some("1.0"));
        assert_eq!(found[0].repo.as_deref(), Some("https://github.com/o/alpha"));
        assert_eq!(found[0].build, None); // not a git folder
    }

    #[test]
    fn build_is_the_commit_count_on_main() {
        let root = tempfile::tempdir().unwrap();
        let d = root.path().join("alpha");
        mk_six(&d, "---\nname: Alpha\nversion: 1.0\n---\n");
        let git = |args: &[&str]| {
            let o = std::process::Command::new("git")
                .arg("-C")
                .arg(&d)
                .args(["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false"])
                .args(args)
                .output()
                .unwrap();
            assert!(o.status.success(), "git {args:?}");
        };
        git(&["init", "-q", "-b", "main"]);
        git(&["add", "."]);
        git(&["commit", "-q", "-m", "one"]);
        git(&["commit", "-q", "--allow-empty", "-m", "two"]);
        git(&["commit", "-q", "--allow-empty", "-m", "three"]);
        assert_eq!(build_count(&d), Some(3));
        assert_eq!(find_projects(root.path()).unwrap()[0].build, Some(3));
        git(&["checkout", "-q", "-b", "feature"]);
        git(&["commit", "-q", "--allow-empty", "-m", "four"]);
        assert_eq!(build_count(&d), Some(3)); // counts main, not the checked-out branch
    }

    #[test]
    fn writes_atomically_and_refuses_on_conflict() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("backlog.md");
        fs::write(&path, "one\n").unwrap();
        write_if_unchanged(&path, "one\n", "two\n").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "two\n");
        assert!(write_if_unchanged(&path, "one\n", "three\n").is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "two\n");
        assert!(!dir.path().join(".backlog.md.baton-tmp").exists());
    }

    fn mk_project(dir: &Path, concept: Option<&str>) {
        fs::create_dir_all(dir).unwrap();
        fs::write(dir.join("backlog.md"), "## Inbox\n").unwrap();
        if let Some(c) = concept {
            fs::write(dir.join("concept.md"), c).unwrap();
        }
    }

    #[test]
    fn project_gets_branch_and_backlog_time() {
        let root = tempfile::tempdir().unwrap();
        let d = root.path().join("alpha");
        mk_six(&d, "---\nname: alpha\n---\n");
        let p = &find_projects(root.path()).unwrap()[0];
        assert_eq!(p.branch, None); // not a git folder
        assert!(p.backlog_changed.unwrap() > 1_600_000_000);
        assert!(!p.added);
        assert!(std::process::Command::new("git").arg("-C").arg(&d).args(["init", "-q", "-b", "trunk"]).status().unwrap().success());
        assert_eq!(current_branch(&d).as_deref(), Some("trunk"));
        let json = serde_json::to_value(&find_projects(root.path()).unwrap()[0]).unwrap();
        assert!(json.get("backlogChanged").is_some() && json.get("branch").is_some() && json["added"] == false);
        assert!(json.get("repo").is_some() && json.get("build").is_some());
        fs::remove_file(d.join("backlog.md")).unwrap();
        assert_eq!(backlog_mtime(&d), None);
    }

    #[test]
    fn list_store_is_tolerant_and_atomic() {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path().join("home");
        assert_eq!(read_list(&home), ProjectList::default());
        fs::create_dir_all(&home).unwrap();
        fs::write(home.join("projects.json"), "{ broken").unwrap();
        assert_eq!(read_list(&home), ProjectList::default());
        fs::write(home.join("projects.json"), r#"{"added":["/x"]}"#).unwrap();
        assert_eq!(read_list(&home).added, vec!["/x".to_string()]);
        write_list(&home, &ProjectList { added: vec![], hidden: vec!["/y".into()] }).unwrap();
        assert_eq!(read_list(&home).hidden, vec!["/y".to_string()]);
        assert!(!home.join("projects.json.tmp").exists());
    }

    #[test]
    fn add_remove_restore_and_list() {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path().join("home");
        let root = tmp.path().join("root");
        mk_six(&root.join("alpha"), "---\nname: Alpha\n---\n");
        let outside = tmp.path().join("outside").join("Zed");
        mk_project(&outside, None);
        let outside_s = outside.to_string_lossy().to_string();
        let alpha = root.join("alpha").to_string_lossy().to_string();

        // No backlog.md, no add.
        let empty = tmp.path().join("empty");
        fs::create_dir_all(&empty).unwrap();
        assert_eq!(add_project_to(&home, &root, &empty.to_string_lossy()).unwrap_err(), "No backlog.md in empty");

        // An outside folder is added once; concept.md is optional.
        add_project_to(&home, &root, &outside_s).unwrap();
        add_project_to(&home, &root, &format!("{outside_s}/")).unwrap();
        assert_eq!(read_list(&home).added, vec![outside_s.clone()]);
        // A scanned project is not added.
        add_project_to(&home, &root, &alpha).unwrap();
        assert_eq!(read_list(&home).added.len(), 1);
        let l = find_projects_with_list(&root, &home).unwrap();
        assert_eq!(l.iter().map(|p| (p.name.as_str(), p.added)).collect::<Vec<_>>(), vec![("Alpha", false), ("Zed", true)]);
        assert_eq!(l[1].folder, "Zed");
        assert!(l[1].backlog_changed.is_some());
        // find_projects stays pure.
        assert_eq!(find_projects(&root).unwrap().len(), 1);

        // Removing an added project drops it; a scanned one is hidden.
        remove_project_from(&home, &outside_s).unwrap();
        assert_eq!(read_list(&home), ProjectList::default());
        remove_project_from(&home, &alpha).unwrap();
        remove_project_from(&home, &alpha).unwrap();
        assert_eq!(read_list(&home).hidden, vec![alpha.clone()]);
        assert!(find_projects_with_list(&root, &home).unwrap().is_empty());
        assert_eq!(hidden_in(&home), vec![HiddenProject { name: "Alpha".into(), path: alpha.clone() }]);
        assert!(root.join("alpha/backlog.md").exists());

        // Restore; and adding a hidden path un-hides it.
        restore_project_in(&home, &alpha).unwrap();
        assert_eq!(find_projects_with_list(&root, &home).unwrap().len(), 1);
        remove_project_from(&home, &alpha).unwrap();
        add_project_to(&home, &root, &alpha).unwrap();
        assert_eq!(read_list(&home), ProjectList::default());

        // Hidden paths that vanished are skipped; added ones that lost backlog.md are not listed.
        remove_project_from(&home, &alpha).unwrap();
        fs::remove_dir_all(root.join("alpha")).unwrap();
        assert!(hidden_in(&home).is_empty());
        add_project_to(&home, &root, &outside_s).unwrap();
        fs::remove_file(outside.join("backlog.md")).unwrap();
        assert!(find_projects_with_list(&root, &home).unwrap().is_empty());
    }
}
