//! Baton's native side: find develop projects, read a project's board files,
//! write `backlog.md` atomically, and tell the window when the files change.

mod bookkeeping;
mod created;
mod ship;
pub mod manager;
pub mod runner;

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
pub struct Project {
    pub name: String,
    pub folder: String,
    pub path: String,
    pub kind: Option<String>,
    pub phase: Option<String>,
    pub version: Option<String>,
    pub next: Option<String>,
    pub open: Option<String>,
    pub updated: Option<String>,
    /// When `origin/main` last moved here (a push, or a fetch of one), unix seconds.
    pub pushed: Option<i64>,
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
}

#[derive(Default)]
struct WatchState(Mutex<Option<RecommendedWatcher>>);

/// `BATON_PROJECTS_ROOT` if set (tests and fixtures), else ~/Personal/Projects.
#[tauri::command]
fn projects_root() -> String {
    if let Ok(root) = std::env::var("BATON_PROJECTS_ROOT") {
        if !root.is_empty() {
            return root;
        }
    }
    let home = std::env::var("HOME").unwrap_or_default();
    format!("{home}/Personal/Projects")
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

/// Top-level folders of `root` whose concept.md header says `status: develop`.
pub fn find_projects(root: &Path) -> Result<Vec<Project>, String> {
    let entries = fs::read_dir(root).map_err(|e| format!("{}: {e}", root.display()))?;
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        let folder = entry.file_name().to_string_lossy().to_string();
        if !path.is_dir() || folder.starts_with('_') || folder.starts_with('.') || folder == "ideas" {
            continue;
        }
        let Ok(concept) = fs::read_to_string(path.join("concept.md")) else { continue };
        if header_field(&concept, "status").as_deref() != Some("develop") {
            continue;
        }
        let name = header_field(&concept, "name").filter(|n| !n.is_empty()).unwrap_or(folder.clone());
        let field = |k: &str| header_field(&concept, k).filter(|v| !v.is_empty());
        out.push(Project {
            name,
            folder,
            path: path.to_string_lossy().to_string(),
            kind: field("kind"),
            phase: field("phase"),
            version: field("version"),
            next: field("next"),
            open: field("open"),
            updated: field("updated"),
            pushed: last_pushed(&path),
        });
    }
    out.sort_by_key(|p| p.name.to_lowercase());
    Ok(out)
}

#[tauri::command]
fn list_projects(root: String) -> Result<Vec<Project>, String> {
    find_projects(Path::new(&root))
}

#[tauri::command]
fn read_board(dir: String) -> BoardFiles {
    let dir = PathBuf::from(dir);
    BoardFiles {
        backlog: fs::read_to_string(dir.join("backlog.md")).ok(),
        changelog: fs::read_to_string(dir.join("changelog.md")).ok(),
        branch: std::process::Command::new("git")
            .arg("-C")
            .arg(&dir)
            .args(["symbolic-ref", "-q", "--short", "HEAD"])
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()),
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

/// While a project runs, Baton owns its backlog: an edit becomes a commit on
/// `main` (through the `_ops` worktree) instead of a change in the folder.
#[tauri::command]
fn write_backlog(m: State<Arc<Manager>>, dir: String, expected: String, content: String) -> Result<(), String> {
    if m.is_running(&dir) {
        return runner::backlog_commit(Path::new(&dir), "Board edit (Baton)", |src| {
            if src == expected {
                Ok(content.clone())
            } else {
                Err("conflict: backlog.md on main changed".into())
            }
        });
    }
    write_if_unchanged(&PathBuf::from(dir).join("backlog.md"), &expected, &content)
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
fn runner_answer(m: State<Arc<Manager>>, dir: String, id: String, answer: String) -> Result<(), String> {
    m.answer(&dir, &id, &answer)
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

/// Triage a raw Inbox line with one tool-less model call; off the main thread.
#[tauri::command]
async fn triage(m: State<'_, Arc<Manager>>, dir: String, prompt: String) -> Result<String, String> {
    let m = m.inner().clone();
    tauri::async_runtime::spawn_blocking(move || m.triage(&dir, &prompt)).await.map_err(|e| e.to_string())?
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
        .manage(WatchState::default())
        .setup(|app| {
            let handle = app.handle().clone();
            let m = Manager::new(
                manager::baton_home(),
                runner::login_path(),
                Box::new(move || {
                    let _ = handle.emit("runner-changed", ());
                }),
            );
            let root = projects_root();
            let paths: Vec<String> =
                find_projects(Path::new(&root)).unwrap_or_default().into_iter().map(|p| p.path).collect();
            m.recover(&paths);
            m.start_usage_poller();
            app.manage(m);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            projects_root,
            list_projects,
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
            triage,
            suggest_models,
            card_models,
            card_created,
            record_created,
            set_card_model,
            set_card_models,
            open_path
        ])
        .run(tauri::generate_context!())
        .expect("error while running Baton");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_header_fields() {
        let text = "---\nname: Duet\nstatus: develop\n---\n# Duet\nstatus: idea\n";
        assert_eq!(header_field(text, "status").as_deref(), Some("develop"));
        assert_eq!(header_field(text, "name").as_deref(), Some("Duet"));
        assert_eq!(header_field("# no header\nstatus: develop", "status"), None);
        let quoted = "---\nnext: \"Amit: review it\"\nversion:\n---\n";
        assert_eq!(header_field(quoted, "next").as_deref(), Some("Amit: review it"));
        assert_eq!(header_field(quoted, "version").as_deref(), Some(""));
    }

    #[test]
    fn finds_only_develop_projects() {
        let root = tempfile::tempdir().unwrap();
        let mk = |folder: &str, status: &str| {
            let d = root.path().join(folder);
            fs::create_dir_all(&d).unwrap();
            fs::write(d.join("concept.md"), format!("---\nname: {folder}\nstatus: {status}\nkind: tool\nversion:\nopen: 3\n---\n")).unwrap();
        };
        mk("alpha", "develop");
        mk("beta", "research");
        mk("_old", "develop");
        let found = find_projects(root.path()).unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].folder, "alpha");
        assert_eq!(found[0].kind.as_deref(), Some("tool"));
        assert_eq!(found[0].open.as_deref(), Some("3"));
        assert_eq!(found[0].version, None);
        assert_eq!(found[0].phase, None);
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
}
