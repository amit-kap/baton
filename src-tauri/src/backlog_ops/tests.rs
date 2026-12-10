//! Each action on a throwaway project with a bare remote: one commit with the
//! exact message, only its files in it, a file that passes the layout check, and
//! the remote holding the commit. The check runs for real when
//! `Develop/check.mjs` is next to the Baton folder.

use super::*;
use crate::runner::FileEdit;
use std::fs;
use std::path::PathBuf;
use std::process::Command;

const CONCEPT: &str = "---\nname: Demo\nversion: 0.1\nrepo: https://github.com/someone/demo\n---\n\n# Demo\n\n> A demo for tests.\n\n## Vision\nTesting.\n\n## First version\nGoal: it works.\n1. Step: does it.\n";
const AGENTS: &str = "# Demo\n\nThe develop process is in `../AGENTS.md`. Read it first.\n\nVerify: `true`\n\n## Rules\nNone.\n";
const README: &str = "# Demo\n\n> A demo for tests.\n\n## Run\nNone.\n\n## Install\nNone.\n\n## Deploy\nNone.\n";
const BACKLOG: &str = "# Backlog\n\n## Inbox\n- **T12** `bug` Short broken thing here\n  (from Duet) What happened and why it matters.\n  Done when: the test passes.\n\n## Open items\n- **T10** `bug` Existing open item\n  Why it is open.\n  Done when: it is done.\n\n### M1 v1\nGoal: users can do the first thing.\n- **T2** `feat` Build the first step\n  What and why.\n  Done when: it works.\n  Question: blue or green?\n- **T3** `feat` Build the second step\n  What and why.\n  Done when: it works.\n\n### M2 Sharing\nGoal: users can share.\n- **T4** `feat` Share with a link\n  What and why.\n  Done when: it works.\n\n### M3 Teams\nGoal: teams work together.\n- **T7** `feat` Invite a teammate\n  What and why.\n  Done when: it works.\n\n## Parked\n- **T6** `ux` Tidy the settings page\n  What and why.\n  Done when: it is tidy.\n";
const CHANGELOG: &str = "# Changelog\n\n## Unreleased\n- **T1** `chore` Set up the project: the stack is in.\n- **T5** dropped: not needed.\n";

struct Fx {
    _tmp: tempfile::TempDir,
    project: PathBuf,
    origin: PathBuf,
    check: Option<PathBuf>,
}

fn sh(dir: &Path, cmd: &str) -> String {
    let out = Command::new("/bin/sh").args(["-c", cmd]).current_dir(dir).output().unwrap();
    assert!(out.status.success(), "{cmd}: {}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

fn fixture() -> Fx {
    let tmp = tempfile::tempdir().unwrap();
    let projects = tmp.path().join("projects");
    let project = projects.join("demo");
    let origin = tmp.path().join("origin.git");
    fs::create_dir_all(&project).unwrap();
    let real_check = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../check.mjs");
    let check = real_check.is_file().then(|| projects.join("check.mjs"));
    if let Some(c) = &check {
        fs::copy(&real_check, c).unwrap();
    }
    sh(tmp.path(), &format!("git init -q --bare -b main {}", origin.display()));
    sh(&project, "git init -q -b main && git config user.name Tester && git config user.email t@example.com");
    for (name, text) in [("concept.md", CONCEPT), ("AGENTS.md", AGENTS), ("CLAUDE.md", "@AGENTS.md\n"), ("README.md", README), ("backlog.md", BACKLOG), ("changelog.md", CHANGELOG)] {
        fs::write(project.join(name), text).unwrap();
    }
    if check.is_some() {
        // The check passes before any action, so a failure after one is the action's.
        sh(&project, "node ../check.mjs .");
    }
    sh(&project, &format!("git add -A && git commit -qm 'Start Demo' && git remote add origin {} && git push -q origin main", origin.display()));
    Fx { _tmp: tmp, project, origin, check }
}

fn file(f: &Fx, name: &str) -> String {
    fs::read_to_string(f.project.join(name)).unwrap()
}

/// Runs the action and checks what every action must do. Returns the new backlog.md.
fn act(f: &Fx, action: Action, message: &str, files: &[&str]) -> String {
    let before = sh(&f.project, "git rev-parse HEAD");
    let landed = run(&f.project, &action).unwrap();
    assert_eq!(landed.message, message);
    assert!(landed.pushed, "{:?}", landed.push_error);
    // One commit on main, with exactly this message.
    assert_eq!(sh(&f.project, &format!("git rev-list --count {before}..main")), "1");
    assert_eq!(sh(&f.project, "git log -1 --format=%B main"), message);
    // Only the expected files.
    let mut changed: Vec<String> = sh(&f.project, "git show --name-only --format= main").lines().map(String::from).collect();
    changed.sort();
    assert_eq!(changed, files);
    // On GitHub, and in the folder.
    assert_eq!(sh(&f.origin, "git rev-parse main"), sh(&f.project, "git rev-parse main"));
    assert_eq!(sh(&f.project, "git status --porcelain"), "");
    if let Some(c) = &f.check {
        let _ = c;
        sh(&f.project, "node ../check.mjs .");
    }
    // The check as the hook ran it, read from the commit.
    file(f, "backlog.md")
}

fn add(title: &str, body: &str, done: &str) -> Action {
    Action::Add { item_type: "feat".into(), title: title.into(), body: body.into(), done_when: done.into() }
}

#[test]
fn add_writes_a_full_inbox_item_with_the_next_id() {
    let f = fixture();
    let out = act(&f, add("Sort the board by date", "Amit wants it.\nIt helps him find things.", "the board sorts"), "Backlog: add T13", &["backlog.md"]);
    let want = BACKLOG.replace(
        "  Done when: the test passes.\n\n## Open items",
        "  Done when: the test passes.\n- **T13** `feat` Sort the board by date\n  Amit wants it.\n  It helps him find things.\n  Done when: the board sorts\n\n## Open items",
    );
    assert_eq!(out, want);
}

#[test]
fn add_needs_a_body_and_a_done_when() {
    let f = fixture();
    assert!(run(&f.project, &add("Sort the board by date", "", "it sorts")).unwrap_err().contains("body"));
    assert!(run(&f.project, &add("Sort the board by date", "Why.", "  ")).unwrap_err().contains("Done when"));
    assert_eq!(sh(&f.project, "git rev-list --count main"), "1");
}

#[test]
fn open_puts_the_item_at_the_end_of_the_items_with_no_milestone() {
    let f = fixture();
    let out = act(&f, Action::Open { id: "T12".into() }, "Backlog: open T12", &["backlog.md"]);
    let want = BACKLOG
        .replace("- **T12** `bug` Short broken thing here\n  (from Duet) What happened and why it matters.\n  Done when: the test passes.\n", "")
        .replace("## Inbox\n\n## Open", "## Inbox\n\n## Open")
        .replace(
            "  Done when: it is done.\n\n### M1 v1",
            "  Done when: it is done.\n- **T12** `bug` Short broken thing here\n  (from Duet) What happened and why it matters.\n  Done when: the test passes.\n\n### M1 v1",
        );
    assert_eq!(out, want);
}

#[test]
fn open_takes_a_parked_item_too() {
    let f = fixture();
    let out = act(&f, Action::Open { id: "T6".into() }, "Backlog: open T6", &["backlog.md"]);
    let open = out.split("## Open items").nth(1).unwrap().split("### M1").next().unwrap();
    assert!(open.contains("**T6**") && open.contains("**T10**"));
    assert!(!out.split("## Parked").nth(1).unwrap().contains("T6"));
}

#[test]
fn open_in_a_milestone_goes_to_the_end_of_that_milestone() {
    let f = fixture();
    let out = act(&f, Action::OpenIn { id: "T12".into(), milestone: "M2".into() }, "Backlog: open T12 in M2", &["backlog.md"]);
    let m2 = out.split("### M2").nth(1).unwrap().split("### M3").next().unwrap();
    let (t4, t12) = (m2.find("**T4**").unwrap(), m2.find("**T12**").unwrap());
    assert!(t4 < t12);
    assert!(m2.trim_end().ends_with("Done when: the test passes."));
    assert!(out.contains("### M3 Teams"));
}

#[test]
fn open_in_the_last_milestone_and_a_missing_one() {
    let f = fixture();
    let out = act(&f, Action::OpenIn { id: "T6".into(), milestone: "M3".into() }, "Backlog: open T6 in M3", &["backlog.md"]);
    assert!(out.split("### M3").nth(1).unwrap().split("## Parked").next().unwrap().contains("**T6**"));
    let err = run(&f.project, &Action::OpenIn { id: "T12".into(), milestone: "M9".into() }).unwrap_err();
    assert!(err.contains("M9"));
}

#[test]
fn park_moves_an_item_to_parked_with_its_lines() {
    let f = fixture();
    let out = act(&f, Action::Park { id: "T10".into() }, "Backlog: park T10", &["backlog.md"]);
    assert!(out.ends_with("  Done when: it is tidy.\n- **T10** `bug` Existing open item\n  Why it is open.\n  Done when: it is done.\n"));
    // An item with a question keeps it.
    let out = act(&f, Action::Park { id: "T2".into() }, "Backlog: park T2", &["backlog.md"]);
    assert!(out.ends_with("  Question: blue or green?\n"));
    // The last item of a milestone may leave it: the milestone closes in the same commit (T10).
    if f.check.is_some() {
        let out = act(&f, Action::Park { id: "T4".into() }, "Backlog: park T4", &["backlog.md", "changelog.md", "concept.md"]);
        assert!(!out.contains("M2 Sharing"));
    }
}

#[test]
fn drop_removes_the_item_and_writes_the_dropped_line() {
    let f = fixture();
    let out = act(&f, Action::Drop { id: "T6".into(), reason: "Not needed\nany more".into() }, "Backlog: drop T6", &["backlog.md", "changelog.md"]);
    assert!(!out.contains("T6"));
    assert_eq!(
        file(&f, "changelog.md"),
        "# Changelog\n\n## Unreleased\n- **T6** dropped: Not needed any more.\n- **T1** `chore` Set up the project: the stack is in.\n- **T5** dropped: not needed.\n"
    );
    assert!(run(&f.project, &Action::Drop { id: "T12".into(), reason: " ".into() }).is_err());
}

#[test]
fn answer_writes_the_answer_under_the_question() {
    let f = fixture();
    let out = act(&f, Action::Answer { id: "T2".into(), answer: "blue".into() }, "Backlog: answer T2", &["backlog.md"]);
    assert!(out.contains("  Question: blue or green?\n  Answer: blue\n"));
    assert!(run(&f.project, &Action::Answer { id: "T10".into(), answer: "x".into() }).is_err());
}

#[test]
fn wrong_moves_are_refused_without_a_commit() {
    let f = fixture();
    assert!(run(&f.project, &Action::Open { id: "T10".into() }).unwrap_err().contains("already"));
    assert!(run(&f.project, &Action::Park { id: "T6".into() }).unwrap_err().contains("already"));
    assert!(run(&f.project, &Action::Open { id: "T99".into() }).unwrap_err().contains("T99"));
    assert_eq!(sh(&f.project, "git rev-list --count main"), "1");
}

#[test]
fn a_failed_push_keeps_the_commit_and_says_so() {
    let f = fixture();
    sh(&f.project, "git remote set-url origin /nonexistent/origin.git");
    let landed = run(&f.project, &Action::Open { id: "T12".into() }).unwrap();
    assert_eq!(landed.message, "Backlog: open T12");
    assert!(!landed.pushed);
    assert!(landed.push_error.is_some());
    assert_eq!(sh(&f.project, "git log -1 --format=%s main"), "Backlog: open T12");
    assert_eq!(sh(&f.origin, "git rev-list --count main"), "1");
}

#[test]
fn the_check_refuses_a_bad_commit_and_nothing_changes() {
    let f = fixture();
    if f.check.is_none() {
        return;
    }
    let before = sh(&f.project, "git rev-parse main");
    let backlog = file(&f, "backlog.md");
    // A title of two words is out of layout (3 to 8).
    let err = run(&f.project, &add("Two words", "Why.", "it works")).unwrap_err();
    assert!(err.contains("3 to 8"), "{err}");
    // A hand-made edit that breaks the layout is refused the same way.
    let err = runner::backlog_action(&f.project, |src, _, _| {
        Ok(FileEdit { backlog: src.replace("## Parked", "## Elsewhere"), changelog: None, concept: None, message: "Backlog: edit T6".into() })
    })
    .unwrap_err();
    assert!(err.contains("Parked"), "{err}");
    assert_eq!(sh(&f.project, "git rev-parse main"), before);
    assert_eq!(file(&f, "backlog.md"), backlog);
    assert_eq!(sh(&f.project, "git status --porcelain"), "");
    assert_eq!(sh(&f.origin, "git rev-parse main"), before);
}

#[test]
fn uncommitted_edits_in_the_folder_are_not_swept_into_a_commit() {
    let f = fixture();
    fs::write(f.project.join("backlog.md"), format!("{BACKLOG}\n")).unwrap();
    assert!(run(&f.project, &Action::Open { id: "T12".into() }).unwrap_err().contains("uncommitted"));
    assert_eq!(sh(&f.project, "git rev-list --count main"), "1");
}

#[test]
fn a_folder_on_another_branch_still_gets_the_commit_on_main() {
    let f = fixture();
    sh(&f.project, "git checkout -q -b other");
    let landed = run(&f.project, &Action::Park { id: "T10".into() }).unwrap();
    assert!(landed.pushed);
    assert_eq!(sh(&f.project, "git log -1 --format=%s main"), "Backlog: park T10");
    assert_eq!(sh(&f.origin, "git rev-parse main"), sh(&f.project, "git rev-parse main"));
}

// ---- T10: a board action that empties a milestone closes it in the same commit

#[test]
fn dropping_the_last_item_of_a_milestone_closes_it() {
    let f = fixture();
    let out = act(&f, Action::Drop { id: "T4".into(), reason: "Not wanted".into() }, "Backlog: drop T4", &["backlog.md", "changelog.md", "concept.md"]);
    assert!(!out.contains("M2 Sharing") && !out.contains("users can share") && out.contains("### M3 Teams") && out.contains("### M1 v1"));
    assert!(file(&f, "concept.md").contains("version: 0.2"), "a later milestone is 0.1 more");
    let log = file(&f, "changelog.md");
    assert!(log.starts_with("# Changelog\n\n## Unreleased\n\n## 0.2 ("), "{log}");
    // The dropped line sits under the new version heading.
    assert!(log.find("**T4** dropped").unwrap() > log.find("## 0.2 (").unwrap());
}

#[test]
fn closing_m1_by_dropping_makes_1_0() {
    let f = fixture();
    act(&f, Action::Drop { id: "T2".into(), reason: "No".into() }, "Backlog: drop T2", &["backlog.md", "changelog.md"]);
    let out = act(&f, Action::Drop { id: "T3".into(), reason: "No".into() }, "Backlog: drop T3", &["backlog.md", "changelog.md", "concept.md"]);
    assert!(!out.contains("M1 v1") && out.contains("### M2 Sharing"));
    assert!(file(&f, "concept.md").contains("version: 1.0"));
    assert!(file(&f, "changelog.md").contains("## 1.0 ("));
}

#[test]
fn an_item_moving_out_of_its_milestone_leaves_it_closed() {
    let f = fixture();
    // T4 is the only item of M2; parking it closes M2 as one commit.
    let out = act(&f, Action::Park { id: "T4".into() }, "Backlog: park T4", &["backlog.md", "changelog.md", "concept.md"]);
    assert!(!out.contains("M2 Sharing") && out.contains("**T4**"));
    assert!(file(&f, "concept.md").contains("version: 0.2"));
}

#[test]
fn a_milestone_with_items_left_is_not_closed() {
    let f = fixture();
    let out = act(&f, Action::Drop { id: "T3".into(), reason: "No".into() }, "Backlog: drop T3", &["backlog.md", "changelog.md"]);
    assert!(out.contains("### M1 v1"));
    assert_eq!(file(&f, "concept.md"), CONCEPT);
    assert!(!file(&f, "changelog.md").contains("0.2 ("));
}
