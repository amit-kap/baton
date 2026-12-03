//! After a run empties Open: rebuild a `platform: macos` project's app from
//! `main` and put it where the old one was, reopening it if it was running.
//!
//! The platform comes from the Projects workflow (concept.md); how to build
//! comes from the project's files:
//! 1. `scripts/build.sh`: the project's own build.
//! 2. `src-tauri/`: `npx tauri build --bundles app`.
//! 3. `electron-builder.*`: the package build, then `electron-builder --mac --dir`.
//!
//! The build runs in a worktree of Baton's (`_build`, detached at `main`) that
//! is kept between builds, so dependencies and compiler caches stay warm and
//! the project folder is never touched, whatever branch it is on.
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant, SystemTime};

use crate::runner::{self, Settings};

const BUILD_TIMEOUT: Duration = Duration::from_secs(45 * 60);

/// The `platform:` value from concept.md on `main`, lowercased, with any
/// note in brackets dropped: "macOS (desktop first)" gives "macos".
pub fn platform(project: &Path) -> Option<String> {
    let concept = runner::git_run(project, &["show", "main:concept.md"]).ok()?;
    let line = concept.lines().find_map(|l| l.trim().strip_prefix("platform:"))?;
    let value = line.split('(').next().unwrap_or("").trim().to_lowercase();
    (!value.is_empty()).then_some(value)
}

/// How to build the app in `dir`, or None when Baton does not know how.
pub fn build_command(dir: &Path) -> Option<String> {
    if dir.join("scripts/build.sh").is_file() {
        return Some("bash scripts/build.sh".into());
    }
    if dir.join("src-tauri").is_dir() {
        return Some("npx tauri build --bundles app".into());
    }
    if ["electron-builder.yml", "electron-builder.yaml", "electron-builder.json"].iter().any(|f| dir.join(f).is_file()) {
        let pm = if dir.join("pnpm-lock.yaml").exists() { "pnpm" } else { "npm" };
        return Some(format!("{pm} run build && npx electron-builder --mac --dir"));
    }
    None
}

pub struct Shipped {
    /// "Monocle.app".
    pub name: String,
    /// Where the new build was put (the build itself when nothing older was found).
    pub places: Vec<PathBuf>,
    /// The app was running and was reopened.
    pub reopened: bool,
    /// This is Baton: the copy it runs from was replaced; restart from here.
    pub restart_self: Option<PathBuf>,
}

/// Build the app from `main`, then install it over the copies that run or sit
/// in /Applications. Baton's own copy is replaced but not restarted: the
/// caller does that when nothing else is running.
pub fn ship(s: &Settings, project: &Path, log: &Path) -> Result<Shipped, String> {
    let dir = build_worktree(project)?;
    let cmd = build_command(&dir).ok_or("Baton does not know how to build this app (no scripts/build.sh, src-tauri or electron-builder)")?;
    if let Some(install) = runner::install_command(&dir) {
        runner::sh_logged(s, &dir, install, log, s.install_timeout).map_err(|e| format!("install failed: {e}. {}", runner::tail(log, 5)))?;
    }
    let start = SystemTime::now() - Duration::from_secs(2);
    runner::sh_logged(s, &dir, &cmd, log, BUILD_TIMEOUT).map_err(|e| format!("{e}. {}", runner::tail(log, 5)))?;
    let built = find_app(&dir, start).ok_or("the build made no .app")?;
    install(&built)
}

/// Baton's `_build` worktree for `project`, detached at the current `main`.
fn build_worktree(project: &Path) -> Result<PathBuf, String> {
    let dir = runner::worktree_root(project).join("_build");
    let wt = dir.to_string_lossy().to_string();
    if !dir.join(".git").exists() {
        if dir.exists() {
            fs::remove_dir_all(&dir).map_err(|e| e.to_string())?;
        }
        let _ = runner::git_run(project, &["worktree", "prune"]);
        fs::create_dir_all(dir.parent().unwrap()).map_err(|e| e.to_string())?;
        runner::git_run(project, &["worktree", "add", "--quiet", "--detach", &wt, "main"])?;
    } else {
        runner::git_run(&dir, &["checkout", "--quiet", "--detach", "--force", "main"])?;
        runner::git_run(&dir, &["reset", "--quiet", "--hard", "main"])?;
    }
    // Untracked files from an older build go; ignored ones (node_modules, target) stay warm.
    runner::git_run(&dir, &["clean", "-fdq"])?;
    Ok(dir)
}

/// The newest `.app` under `dir` whose Info.plist was written since `since`.
pub fn find_app(dir: &Path, since: SystemTime) -> Option<PathBuf> {
    fn walk(d: &Path, depth: usize, since: SystemTime, best: &mut Option<(SystemTime, PathBuf)>) {
        let Ok(entries) = fs::read_dir(d) else { return };
        for e in entries.flatten() {
            let p = e.path();
            if !p.is_dir() || p.is_symlink() {
                continue;
            }
            let name = e.file_name().to_string_lossy().to_string();
            if name == "node_modules" || name == ".git" {
                continue;
            }
            if name.ends_with(".app") {
                if let Ok(t) = fs::metadata(p.join("Contents/Info.plist")).and_then(|m| m.modified()) {
                    if t >= since && best.as_ref().map_or(true, |(b, _)| t > *b) {
                        *best = Some((t, p));
                    }
                }
                continue;
            }
            if depth > 0 {
                walk(&p, depth - 1, since, best);
            }
        }
    }
    let mut best = None;
    walk(dir, 8, since, &mut best);
    best.map(|(_, p)| p)
}

pub fn bundle_id(app: &Path) -> Option<String> {
    let out = Command::new("/usr/bin/plutil")
        .args(["-extract", "CFBundleIdentifier", "raw", "-o", "-"])
        .arg(app.join("Contents/Info.plist"))
        .output()
        .ok()?;
    let id = String::from_utf8_lossy(&out.stdout).trim().to_string();
    (out.status.success() && !id.is_empty()).then_some(id)
}

/// The `.app` a process runs from, from its command line.
pub fn app_of(command: &str) -> Option<PathBuf> {
    let i = command.find(".app/Contents/MacOS/")?;
    Some(PathBuf::from(&command[..i + 4]))
}

/// Running processes of the app with this bundle ID: (pid, its .app).
fn running(id: &str) -> Vec<(u32, PathBuf)> {
    let Ok(out) = Command::new("/bin/ps").args(["-axo", "pid=,command="]).output() else { return vec![] };
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|l| {
            let l = l.trim_start();
            let (pid, cmd) = l.split_once(' ')?;
            let app = app_of(cmd.trim_start())?;
            (bundle_id(&app).as_deref() == Some(id)).then(|| (pid.parse().ok(), app)).and_then(|(p, a)| Some((p?, a)))
        })
        .collect()
}

/// Put `built` where the app is: over each running copy and the one in
/// /Applications. Running copies are quit first and the first one reopened.
fn install(built: &Path) -> Result<Shipped, String> {
    let name = built.file_name().unwrap().to_string_lossy().to_string();
    let id = bundle_id(built).ok_or("the new build has no bundle ID")?;
    let me = std::process::id();
    let own_app = std::env::current_exe().ok().and_then(|p| app_of(&p.to_string_lossy()));

    let live = running(&id);
    let mut places: Vec<PathBuf> = Vec::new();
    for (_, app) in &live {
        if !places.contains(app) {
            places.push(app.clone());
        }
    }
    let applications = PathBuf::from("/Applications").join(&name);
    if bundle_id(&applications).as_deref() == Some(id.as_str()) && !places.contains(&applications) {
        places.push(applications);
    }
    places.retain(|p| p != built);

    // Quit the running copies (never Baton itself), and wait for them to go.
    let others: Vec<u32> = live.iter().map(|(pid, _)| *pid).filter(|p| *p != me).collect();
    for pid in &others {
        let _ = Command::new("/bin/kill").args(["-TERM", &pid.to_string()]).status();
    }
    let deadline = Instant::now() + Duration::from_secs(15);
    while others.iter().any(|p| alive(*p)) && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(200));
    }

    for place in &places {
        replace(built, place)?;
    }

    let restart_self = own_app.filter(|a| live.iter().any(|(pid, app)| *pid == me && app == a));
    let reopen = live.iter().find(|(pid, _)| *pid != me).map(|(_, app)| app.clone());
    if let Some(app) = &reopen {
        let _ = Command::new("/usr/bin/open").arg(app).status();
    }
    if places.is_empty() {
        places.push(built.to_path_buf());
    }
    Ok(Shipped { name, places, reopened: reopen.is_some(), restart_self })
}

fn alive(pid: u32) -> bool {
    Command::new("/bin/kill").args(["-0", &pid.to_string()]).stderr(Stdio::null()).status().map(|s| s.success()).unwrap_or(false)
}

/// Swap `place` for a copy of `built`: copy beside it, then two renames, so
/// a failed copy leaves the old app in place.
fn replace(built: &Path, place: &Path) -> Result<(), String> {
    let fresh = place.with_extension("app.baton-new");
    let old = place.with_extension("app.baton-old");
    let _ = fs::remove_dir_all(&fresh);
    let _ = fs::remove_dir_all(&old);
    let ok = Command::new("/usr/bin/ditto").arg(built).arg(&fresh).status().map(|s| s.success()).unwrap_or(false);
    if !ok {
        let _ = fs::remove_dir_all(&fresh);
        return Err(format!("could not copy the new build to {}", place.display()));
    }
    if place.exists() {
        fs::rename(place, &old).map_err(|e| format!("{}: {e}", place.display()))?;
    }
    fs::rename(&fresh, place).map_err(|e| format!("{}: {e}", place.display()))?;
    let _ = fs::remove_dir_all(&old);
    Ok(())
}

/// Open Baton again from `app` once this process has gone, then quit.
pub fn restart_self(app: &Path) -> ! {
    let script = format!("sleep 2; /usr/bin/open {}", runner::shell_quote(&app.to_string_lossy()));
    let _ = Command::new("/bin/sh")
        .args(["-c", &script])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();
    std::process::exit(0);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_platform_from_main() {
        let tmp = tempfile::tempdir().unwrap();
        let d = tmp.path();
        let sh = |c: &str| assert!(Command::new("/bin/sh").args(["-c", c]).current_dir(d).status().unwrap().success(), "{c}");
        sh("git init -q -b main && git config user.name T && git config user.email t@t");
        sh("printf -- '---\\nname: X\\nplatform: macOS (desktop first)\\n---\\n' > concept.md && git add -A && git commit -qm a");
        assert_eq!(platform(d).as_deref(), Some("macos"));
        sh("printf -- '---\\nplatform: npm\\n---\\n' > concept.md");
        assert_eq!(platform(d).as_deref(), Some("macos"), "main, not the folder");
    }

    #[test]
    fn builds_from_main_in_its_own_worktree() {
        let tmp = tempfile::tempdir().unwrap();
        let project = tmp.path().join("projects").join("demo");
        fs::create_dir_all(project.join("scripts")).unwrap();
        let sh = |d: &Path, c: &str| assert!(Command::new("/bin/sh").args(["-c", c]).current_dir(d).status().unwrap().success(), "{c}");
        sh(&project, "git init -q -b main && git config user.name T && git config user.email t@t");
        let script = "set -e\nA='dist/Demo App.app/Contents'\nmkdir -p \"$A\"\nprintf '<?xml version=\"1.0\"?><plist version=\"1.0\"><dict><key>CFBundleIdentifier</key><string>test.baton.demo</string></dict></plist>' > \"$A/Info.plist\"\n";
        fs::write(project.join("scripts/build.sh"), script).unwrap();
        fs::write(project.join(".gitignore"), "dist/\n").unwrap();
        sh(&project, "git add -A && git commit -qm init && git switch -q -c elsewhere && rm scripts/build.sh");
        let s = Settings {
            home: tmp.path().join("home"),
            agent_cmd: String::new(),
            path_env: std::env::var("PATH").unwrap(),
            verify_timeout: Duration::from_secs(30),
            install_timeout: Duration::from_secs(30),
            stall_timeout: Duration::from_secs(30),
            agent_timeout: Duration::from_secs(30),
        };
        let shipped = ship(&s, &project, &tmp.path().join("build.log")).unwrap();
        assert_eq!(shipped.name, "Demo App.app");
        assert!(!shipped.reopened && shipped.restart_self.is_none());
        let built = runner::worktree_root(&project).join("_build/dist/Demo App.app");
        assert_eq!(shipped.places, vec![built.clone()], "nothing older to replace: the build itself");
        assert_eq!(bundle_id(&built).as_deref(), Some("test.baton.demo"));
        assert!(!project.join("dist").exists(), "the project folder is untouched");
        // A second build reuses the worktree.
        assert!(ship(&s, &project, &tmp.path().join("build.log")).is_ok());
    }

    #[test]
    fn picks_the_build_from_the_files() {
        let tmp = tempfile::tempdir().unwrap();
        let d = tmp.path();
        assert_eq!(build_command(d), None);
        fs::write(d.join("electron-builder.yml"), "").unwrap();
        fs::write(d.join("pnpm-lock.yaml"), "").unwrap();
        assert_eq!(build_command(d).as_deref(), Some("pnpm run build && npx electron-builder --mac --dir"));
        fs::create_dir(d.join("src-tauri")).unwrap();
        assert_eq!(build_command(d).as_deref(), Some("npx tauri build --bundles app"));
        fs::create_dir(d.join("scripts")).unwrap();
        fs::write(d.join("scripts/build.sh"), "").unwrap();
        assert_eq!(build_command(d).as_deref(), Some("bash scripts/build.sh"));
    }

    #[test]
    fn finds_the_new_app_and_its_running_path() {
        let tmp = tempfile::tempdir().unwrap();
        let d = tmp.path();
        let old = d.join("out/Old.app/Contents");
        fs::create_dir_all(&old).unwrap();
        fs::write(old.join("Info.plist"), "").unwrap();
        let since = SystemTime::now();
        std::thread::sleep(Duration::from_millis(20));
        let new = d.join("src-tauri/target/release/bundle/macos/New.app/Contents");
        fs::create_dir_all(&new).unwrap();
        fs::write(new.join("Info.plist"), "").unwrap();
        fs::create_dir_all(d.join("node_modules/x/Hidden.app/Contents")).unwrap();
        fs::write(d.join("node_modules/x/Hidden.app/Contents/Info.plist"), "").unwrap();
        assert_eq!(find_app(d, since), Some(d.join("src-tauri/target/release/bundle/macos/New.app")));
        assert_eq!(
            app_of("/Applications/Codex Usage Bar.app/Contents/MacOS/CodexUsageBar --flag"),
            Some(PathBuf::from("/Applications/Codex Usage Bar.app"))
        );
        assert_eq!(app_of("/usr/bin/git status"), None);
    }
}
