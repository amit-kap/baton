//! End-to-end runner tests on throwaway repos with a fake agent.
//! Each test builds: <tmp>/projects/demo (the user's folder, on main),
//! <tmp>/origin.git (a bare remote), and runs one item.

use super::*;
use std::path::PathBuf;

struct Fixture {
    _tmp: tempfile::TempDir,
    project: PathBuf,
    origin: PathBuf,
    settings: Settings,
}

const BACKLOG: &str = "# Backlog\n\n## Inbox\n\n## Open items\n- **T1** `feat` Write the hello file\n  Create hello.txt with the word hi.\n  Done when: hello.txt exists.\n- **T2** `bug` Fix the second thing\n  It is broken in a small way.\n  Done when: it works again.\n\n## Parked\n- **T3** `ux` Tidy the settings page\n  Later.\n  Done when: it is tidy.\n";
const CHANGELOG: &str = "# Changelog\n\n## Unreleased\n- **T10** `feat` First thing: it was built.\n";
const CONCEPT: &str = "---\nname: Demo\nversion: 1.0\nrepo: https://github.com/someone/demo\n---\n\n# Demo\n\n> A demo for tests.\n\n## Vision\nTesting.\n\n## First version\nGoal: it works.\n1. Step: does it.\n";
const README: &str = "# Demo\n\n> A demo for tests.\n\n## Run\nNone.\n\n## Install\nNone.\n\n## Deploy\nNone.\n";

fn sh(dir: &Path, cmd: &str) {
    let st = Command::new("/bin/sh").args(["-c", cmd]).current_dir(dir).status().unwrap();
    assert!(st.success(), "{cmd}");
}

fn verdict_line(status: &str, summary: &str, question: &str) -> String {
    let v = serde_json::json!({"type":"result","subtype":"success","is_error":false,
        "structured_output":{"status":status,"summary":summary,"question":question,"options":[]}});
    v.to_string()
}

/// `body` runs in the worktree before the agent prints `last`.
fn agent(body: &str, last: &str) -> String {
    format!("cat > /dev/null; {body}; printf '%s\\n' {}", shell_quote(last))
}

fn fixture(verify: Option<&str>, agent_cmd: String) -> Fixture {
    let tmp = tempfile::tempdir().unwrap();
    let project = tmp.path().join("projects").join("demo");
    let origin = tmp.path().join("origin.git");
    fs::create_dir_all(&project).unwrap();
    sh(tmp.path(), &format!("git init -q --bare -b main {}", origin.display()));
    sh(&project, "git init -q -b main && git config user.name Tester && git config user.email t@example.com");
    let pointer = "The develop process is in `../AGENTS.md`. Read it first.";
    let agents = match verify {
        Some(v) => format!("# Demo\n\n{pointer}\n\nVerify: `{v}`\n\n## Rules\nNone.\n"),
        None => format!("# Demo\n\n{pointer}\n\n## Rules\nNone.\n"),
    };
    fs::write(project.join("AGENTS.md"), agents).unwrap();
    fs::write(project.join("CLAUDE.md"), "@AGENTS.md\n").unwrap();
    fs::write(project.join("README.md"), README).unwrap();
    fs::write(project.join("backlog.md"), BACKLOG).unwrap();
    fs::write(project.join("changelog.md"), CHANGELOG).unwrap();
    fs::write(project.join("concept.md"), CONCEPT).unwrap();
    // The real check, where Develop keeps it: every landing commit runs it as its hook.
    let real_check = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../check.mjs");
    if real_check.is_file() {
        fs::copy(&real_check, tmp.path().join("projects").join("check.mjs")).unwrap();
        if verify.is_some() {
            sh(&project, "node ../check.mjs .");
        }
    }
    sh(&project, &format!("git add -A && git commit -qm init && git remote add origin {} && git push -q origin main", origin.display()));
    let settings = Settings {
        home: tmp.path().join("home"),
        agent_cmd,
        path_env: std::env::var("PATH").unwrap(),
        verify_timeout: Duration::from_secs(30),
        install_timeout: Duration::from_secs(30),
        stall_timeout: Duration::from_secs(10),
        agent_timeout: Duration::from_secs(30),
    };
    Fixture { _tmp: tmp, project, origin, settings }
}

fn run(f: &Fixture, id: &str) -> Result<Outcome, String> {
    run_with(f, id, 1, &|| false)
}

/// The run log numbers the fixture passes in.
fn pct() -> runlog::UsagePct {
    runlog::UsagePct { five_hour: Some(10.0), seven_day: Some(20.0) }
}

fn run_with(f: &Fixture, id: &str, attempt: u32, stop: &dyn Fn() -> bool) -> Result<Outcome, String> {
    let mut phases = Vec::new();
    let mut progress = |p: &str, _: &str| phases.push(p.to_string());
    let mut usage = |_: &serde_json::Value| {};
    let mut r = ItemRun {
        settings: &f.settings,
        project: &f.project,
        id,
        attempt,
        stop,
        progress: &mut progress,
        usage: &mut usage,
        model: "sonnet".into(),
        effort: "medium".into(),
        usage_pct: &pct,
    };
    run_item(&mut r)
}

/// Every run line the log holds, oldest first.
fn runs(f: &Fixture) -> Vec<runlog::RunRecord> {
    runlog::read(&f.settings.home)
        .into_iter()
        .filter_map(|e| match e {
            runlog::Entry::Run(r) => Some(r),
            _ => None,
        })
        .collect()
}

/// The one run line, checked as a whole line.
fn one_run(f: &Fixture, item: &str, outcome: &str, reason: &str) -> runlog::RunRecord {
    let all = runs(f);
    assert_eq!(all.len(), 1, "{all:?}");
    let r = all.into_iter().next().unwrap();
    check_line(&r, item, outcome, reason);
    r
}

fn check_line(r: &runlog::RunRecord, item: &str, outcome: &str, reason: &str) {
    assert_eq!((r.v, r.project.as_str(), r.item.as_str()), (1, "demo", item));
    assert!(!r.run_id.is_empty());
    assert!(r.started_at > 0 && r.started_at <= r.at, "{r:?}");
    assert!(r.attempt >= 1);
    assert_eq!((r.model.as_str(), r.effort.as_str()), ("sonnet", "medium"));
    assert!(r.phase_ms.contains_key("sync"), "{:?}", r.phase_ms);
    assert_eq!((r.outcome.as_str(), r.reason.as_str()), (outcome, reason), "{r:?}");
    assert_eq!(r.usage_end, pct());
}

/// The one `ask` line in the Needs input log, checked against the run line.
fn one_ask(f: &Fixture, item: &str, cause: &str) -> asks::Ask {
    let lines = asks::read(&f.settings.home);
    assert_eq!(lines.len(), 1, "{lines:?}");
    let asks::AskLine::Ask(a) = lines.into_iter().next().unwrap() else { panic!("not an ask line") };
    assert_eq!((a.v, a.project.as_str(), a.item.as_str(), a.cause.as_str()), (1, "demo", item, cause));
    assert!(a.at > 0 && !a.question.is_empty());
    assert_eq!(a.model.as_deref(), Some("sonnet"));
    assert_eq!(a.run_id.as_deref(), runs(f).last().map(|r| r.run_id.as_str()));
    a
}

fn main_file(f: &Fixture, name: &str) -> String {
    let out = Command::new("git").arg("-C").arg(&f.project).args(["show", &format!("main:{name}")]).output().unwrap();
    String::from_utf8(out.stdout).unwrap()
}

/// The run folder of the last run of `id`.
fn run_dir_of(f: &Fixture, id: &str) -> PathBuf {
    let dir = f.settings.home.join("runs").join("demo").join(id.to_lowercase());
    let mut runs: Vec<PathBuf> = fs::read_dir(dir).unwrap().map(|e| e.unwrap().path()).collect();
    runs.sort();
    runs.pop().unwrap()
}

fn origin_has_branch(f: &Fixture, branch: &str) -> bool {
    git_ok(&f.origin, &["rev-parse", "--verify", "--quiet", &format!("refs/heads/{branch}")])
}

#[test]
fn done_merges_one_commit_with_bookkeeping_and_pushes() {
    let f = fixture(Some("test -f hello.txt"), agent("echo hi > hello.txt", &verdict_line("done", "Added hello.txt.", "")));
    let out = run(&f, "T1").unwrap();
    let Outcome::Done { pushed, push_error, .. } = out else { panic!("{out:?}") };
    assert!(pushed, "{push_error:?}");
    // The user's folder was fast-forwarded: the file is there.
    assert_eq!(fs::read_to_string(f.project.join("hello.txt")).unwrap(), "hi\n");
    // ONE commit, with exactly this message, holding the work, the backlog and the changelog.
    assert_eq!(git(&f.project, &["rev-list", "--count", "main"]).unwrap(), "2", "init and the one landing commit");
    assert_eq!(git(&f.project, &["log", "-1", "--format=%B", "main"]).unwrap(), "T1 feat: Write the hello file");
    assert_eq!(git(&f.project, &["diff", "--name-only", "main~1", "main"]).unwrap(), "backlog.md\nchangelog.md\nhello.txt");
    let backlog = main_file(&f, "backlog.md");
    assert_eq!(backlog, BACKLOG.replace("- **T1** `feat` Write the hello file\n  Create hello.txt with the word hi.\n  Done when: hello.txt exists.\n", ""));
    let log = main_file(&f, "changelog.md");
    assert_eq!(log, CHANGELOG.replace("## Unreleased\n", "## Unreleased\n- **T1** `feat` Write the hello file: Added hello.txt.\n"));
    assert_eq!(main_file(&f, "concept.md"), CONCEPT, "the concept header is never written");
    assert!(landed(&f.project, "T1"));
    // It passes the real check, and GitHub has it.
    if f.project.parent().unwrap().join("check.mjs").is_file() {
        sh(&f.project, "node ../check.mjs .");
    }
    let remote = git(&f.origin, &["rev-parse", "main"]).unwrap();
    assert_eq!(remote, git(&f.project, &["rev-parse", "main"]).unwrap());
    assert!(!branch_exists(&f.project, "item/T1"));
    assert!(!origin_has_branch(&f, "item/T1"));
    assert!(!worktree_root(&f.project).join("t1").exists());
    // The run log: one full line.
    let rec = one_run(&f, "T1", "done", "done");
    assert_eq!(rec.usage_start, pct());
    for phase in ["agent", "verify", "publish"] {
        assert!(rec.phase_ms.contains_key(phase), "{phase}: {:?}", rec.phase_ms);
    }
    assert_eq!(rec.files_changed, Some(1));
    assert_eq!(rec.insertions, Some(1));
    assert_eq!(rec.deletions, Some(0));
    assert_eq!(rec.commit, Some(git(&f.project, &["rev-parse", "main"]).unwrap()));
    assert_eq!(rec.rebase_rounds, 1);
    assert_eq!(rec.verdict.as_deref(), Some("done"));
    assert_eq!(rec.detail, "");
    assert_eq!(rec.cost_usd, None, "the fake agent reports no cost");
}

#[test]
fn the_check_runs_on_the_landing_commit_and_a_refusal_is_a_fix_round() {
    // The agent leaves a stray .md file at the top of the project: the check refuses the commit.
    let f = fixture(Some("true"), agent("echo hi > hello.txt; echo x > notes.md", &verdict_line("done", "Added.", "")));
    if !f.project.parent().unwrap().join("check.mjs").is_file() {
        return; // Develop/check.mjs is not next to this checkout
    }
    let Outcome::NeedsInput { question } = run(&f, "T1").unwrap() else { panic!() };
    assert!(question.starts_with("The check refused the commit") && question.contains("notes.md"), "{question}");
    one_run(&f, "T1", "needs_input", "verify_failed");
    assert!(!git_ok(&f.project, &["cat-file", "-e", "main:hello.txt"]), "nothing landed");
    assert!(origin_has_branch(&f, "item/T1"), "the work is on its pushed branch");
    assert!(run_dir_of(&f, "T1").join("events-fix3.ndjson").exists(), "three rounds of fixes");
}

#[test]
fn needs_input_parks_the_branch_and_asks_in_the_backlog() {
    let verdict = serde_json::json!({"type":"result","subtype":"success","is_error":false,
        "structured_output":{"status":"needs_input","summary":"","question":"Which colour?","options":["Red","Blue"]}});
    let f = fixture(Some("true"), agent("echo draft > draft.txt", &verdict.to_string()));
    let out = run(&f, "T2").unwrap();
    let asked = "Which colour? Options: Red / Blue.";
    assert_eq!(out, Outcome::NeedsInput { question: asked.into() });
    let rec = one_run(&f, "T2", "needs_input", "agent_asked");
    assert_eq!((rec.detail.as_str(), rec.verdict.as_deref()), (asked, Some("needs_input")));
    let ask = one_ask(&f, "T2", "agent_question");
    assert_eq!((ask.question.as_str(), ask.options.as_slice()), (asked, ["Red".to_string(), "Blue".to_string()].as_slice()));
    let backlog = main_file(&f, "backlog.md");
    assert!(backlog.contains(&format!("  Done when: it works again.\n  Question: {asked}\n\n## Parked")), "{backlog}");
    assert_eq!(main_file(&f, "concept.md"), CONCEPT, "the concept header is never written");
    assert_eq!(git(&f.project, &["log", "-1", "--format=%s", "main"]).unwrap(), "Backlog: question on T2");
    assert_eq!(git(&f.project, &["rev-list", "--count", "main"]).unwrap(), "2", "init and the question");
    assert_eq!(git(&f.project, &["diff", "--name-only", "main~1", "main"]).unwrap(), "backlog.md");
    assert!(branch_exists(&f.project, "item/T2"));
    assert!(git(&f.project, &["show", "item/T2:draft.txt"]).is_ok(), "WIP kept on the branch");
    assert!(origin_has_branch(&f, "item/T2"), "and pushed");
    assert_eq!(git(&f.origin, &["rev-parse", "main"]).unwrap(), git(&f.project, &["rev-parse", "main"]).unwrap(), "the question is pushed too");
    assert!(!worktree_root(&f.project).join("t2").exists());
    // The user's folder follows main.
    assert_eq!(fs::read_to_string(f.project.join("backlog.md")).unwrap(), backlog);
}

#[test]
fn a_question_with_no_work_drops_the_branch() {
    let f = fixture(Some("true"), agent("true", &verdict_line("needs_input", "", "Which colour?")));
    let out = run(&f, "T2").unwrap();
    assert!(matches!(out, Outcome::NeedsInput { .. }), "{out:?}");
    assert!(!branch_exists(&f.project, "item/T2"), "nothing to keep, so the next start begins from main");
    assert!(!origin_has_branch(&f, "item/T2"));
}

#[test]
fn a_parked_branch_picks_up_newer_main() {
    // First run parks T2 with a draft, on the main of that moment.
    let mut f = fixture(Some("test -f fix.txt && test -f draft.txt"), agent("echo draft > draft.txt", &verdict_line("needs_input", "", "Which colour?")));
    assert!(matches!(run(&f, "T2").unwrap(), Outcome::NeedsInput { .. }));
    // A fix lands on main while the card waits (like a fix to install).
    sh(&f.project, "echo fixed > fix.txt && git add fix.txt && git commit -qm fix");
    // The restart sees both the fix and its own draft.
    f.settings.agent_cmd = agent("test -f fix.txt && test -f draft.txt && echo hi > hello.txt", &verdict_line("done", "Done.", ""));
    let out = run(&f, "T2").unwrap();
    assert!(matches!(out, Outcome::Done { .. }), "{out:?}");
    assert_eq!(fs::read_to_string(f.project.join("hello.txt")).unwrap(), "hi\n");
    assert!(!origin_has_branch(&f, "item/T2"), "the pushed branch goes when the item lands");
}

#[test]
fn red_verify_gets_three_fix_rounds_then_asks() {
    let f = fixture(Some("echo nope && false"), agent("echo hi > hello.txt", &verdict_line("done", "x", "")));
    let out = run(&f, "T1").unwrap();
    let Outcome::NeedsInput { question } = out else { panic!("{out:?}") };
    assert!(question.starts_with("Verify failed"), "{question}");
    assert!(question.contains("nope"));
    let rec = one_run(&f, "T1", "needs_input", "verify_failed");
    assert!(rec.detail.starts_with("Verify failed"), "{}", rec.detail);
    assert_eq!(one_ask(&f, "T1", "verify_failed").question, question);
    assert!(rec.phase_ms.contains_key("verify") && !rec.phase_ms.contains_key("publish"));
    assert_eq!(git(&f.project, &["rev-list", "--count", "main"]).unwrap(), "2", "only the question commit");
    // The first run and three rounds of fixes, each told what failed.
    let dir = run_dir_of(&f, "T1");
    for n in 1..=3 {
        assert!(dir.join(format!("events-fix{n}.ndjson")).exists(), "round {n}");
    }
    assert!(!dir.join("events-fix4.ndjson").exists(), "never a fourth");
    assert!(fs::read_to_string(dir.join("prompt-fix1.md")).unwrap().contains("nope"));
    assert!(origin_has_branch(&f, "item/T1"));
}

#[test]
fn a_failing_item_leaves_a_pushed_branch_and_a_question_commit() {
    let f = fixture(Some("false"), agent("echo hi > hello.txt", &verdict_line("done", "x", "")));
    assert!(matches!(run(&f, "T1").unwrap(), Outcome::NeedsInput { .. }));
    // The half-done work is on `item/T1` on GitHub.
    assert_eq!(git(&f.origin, &["show", "item/T1:hello.txt"]).unwrap(), "hi");
    assert_eq!(git(&f.origin, &["rev-parse", "item/T1"]).unwrap(), git(&f.project, &["rev-parse", "item/T1"]).unwrap());
    // main holds only the question, as one checked commit that GitHub has.
    assert_eq!(git(&f.project, &["log", "-1", "--format=%B", "main"]).unwrap(), "Backlog: question on T1");
    assert_eq!(git(&f.origin, &["rev-parse", "main"]).unwrap(), git(&f.project, &["rev-parse", "main"]).unwrap());
    let backlog = main_file(&f, "backlog.md");
    assert!(backlog.contains("  Done when: hello.txt exists.\n  Question: Verify failed"), "{backlog}");
    assert!(backlog.contains("**T1**"), "the item stays in Open items");
    assert!(!git_ok(&f.project, &["cat-file", "-e", "main:hello.txt"]));
    if f.project.parent().unwrap().join("check.mjs").is_file() {
        sh(&f.project, "node ../check.mjs .");
    }
    // A run that comes back to T1 starts from the pushed branch.
    let mut f = f;
    f.settings.agent_cmd = agent("test -f hello.txt && echo more >> hello.txt", &verdict_line("done", "Fixed.", ""));
    sh(&f.project, "git branch -D item/T1");
    sh(&f.project, "git update-ref -d refs/remotes/origin/item/T1");
    fs::write(f.project.join("AGENTS.md"), fs::read_to_string(f.project.join("AGENTS.md")).unwrap().replace("`false`", "`test -f hello.txt`")).unwrap();
    sh(&f.project, "git commit -qam verify && git push -q origin main");
    assert!(matches!(run(&f, "T1").unwrap(), Outcome::Done { pushed: true, .. }));
    assert_eq!(fs::read_to_string(f.project.join("hello.txt")).unwrap(), "hi\nmore\n", "it began from the branch's work");
    assert!(!origin_has_branch(&f, "item/T1"));
}

#[test]
fn touching_the_checks_is_not_merged() {
    let f = fixture(Some("true"), agent("echo more >> AGENTS.md", &verdict_line("done", "x", "")));
    let Outcome::NeedsInput { question } = run(&f, "T1").unwrap() else { panic!() };
    assert!(question.contains("touches the checks: AGENTS.md"), "{question}");
    one_run(&f, "T1", "needs_input", "guard");
    one_ask(&f, "T1", "guard");
}

#[test]
fn no_verify_line_refuses_to_start() {
    let f = fixture(None, agent("true", &verdict_line("done", "x", "")));
    assert!(run(&f, "T1").unwrap_err().contains("Verify"));
}

#[test]
fn a_dirty_folder_blocks_the_merge_until_it_is_clean() {
    let f = fixture(Some("true"), agent("echo hi > hello.txt", &verdict_line("done", "Added.", "")));
    fs::write(f.project.join("hello.txt"), "mine\n").unwrap(); // untracked, in the way
    let out = run(&f, "T1").unwrap();
    assert!(matches!(out, Outcome::Blocked { .. }), "{out:?}");
    let rec = one_run(&f, "T1", "blocked", "blocked");
    assert!(rec.detail.starts_with("Merged work is waiting"), "{}", rec.detail);
    assert_eq!(fs::read_to_string(f.project.join("hello.txt")).unwrap(), "mine\n", "never overwritten");
    fs::remove_file(f.project.join("hello.txt")).unwrap();
    let out = retry_blocked(&f.project, "T1").unwrap();
    assert!(matches!(out, Outcome::Done { pushed: true, .. }), "{out:?}");
    assert_eq!(fs::read_to_string(f.project.join("hello.txt")).unwrap(), "hi\n");
}

#[test]
fn blocked_work_that_main_moved_past_runs_again_cleanly() {
    let f = fixture(Some("true"), agent("echo hi > hello.txt", &verdict_line("done", "Added.", "")));
    fs::write(f.project.join("hello.txt"), "mine\n").unwrap();
    assert!(matches!(run(&f, "T1").unwrap(), Outcome::Blocked { .. }));
    // He clears the way but commits something first: the waiting commit is stale.
    fs::remove_file(f.project.join("hello.txt")).unwrap();
    sh(&f.project, "echo y > y.txt && git add y.txt && git commit -qm y");
    assert!(retry_blocked(&f.project, "T1").unwrap_err().contains("main moved"));
    assert!(!worktree_root(&f.project).join("t1").exists(), "parked");
    assert_eq!(git(&f.project, &["log", "-1", "--format=%s", "item/T1"]).unwrap(), "T1: work (Baton)", "back to work in progress");
    assert!(git(&f.project, &["show", "item/T1:backlog.md"]).unwrap().contains("**T1**"), "bookkeeping taken back out");
    assert!(!git(&f.project, &["show", "item/T1:changelog.md"]).unwrap().contains("**T1**"));
    // The card is still in Open: running it again lands it, with one changelog line.
    assert!(matches!(run(&f, "T1").unwrap(), Outcome::Done { .. }));
    assert_eq!(main_file(&f, "changelog.md").matches("**T1**").count(), 1);
    assert!(!main_file(&f, "backlog.md").contains("**T1**"));
}

#[test]
fn folder_on_another_branch_gets_main_by_ref_only() {
    let f = fixture(Some("true"), agent("echo hi > hello.txt", &verdict_line("done", "Added.", "")));
    sh(&f.project, "git switch -q -c mine");
    assert!(matches!(run(&f, "T1").unwrap(), Outcome::Done { .. }));
    assert!(!f.project.join("hello.txt").exists(), "folder untouched");
    assert!(git(&f.project, &["show", "main:hello.txt"]).is_ok());
}

#[test]
fn origin_ahead_is_pulled_first() {
    let f = fixture(Some("true"), agent("echo hi > hello.txt", &verdict_line("done", "Added.", "")));
    // Someone pushes from elsewhere.
    let other = f._tmp.path().join("other");
    sh(f._tmp.path(), &format!("git clone -q {} other", f.origin.display()));
    sh(&other, "git config user.name O && git config user.email o@e && echo x > other.txt && git add -A && git commit -qm other && git push -q origin main");
    assert!(matches!(run(&f, "T1").unwrap(), Outcome::Done { pushed: true, .. }));
    assert!(f.project.join("other.txt").exists());
    assert_eq!(git(&f.project, &["rev-list", "--count", "main"]).unwrap(), "3", "init, other, the landing commit");
}

#[test]
fn usage_limit_requeues_instead_of_asking() {
    let line = r#"{"type":"rate_limit_event","rate_limit_info":{"status":"rejected","resetsAt":1800000000}}"#;
    let f = fixture(Some("true"), format!("cat >/dev/null; printf '%s\\n' {}; exit 1", shell_quote(line)));
    let out = run(&f, "T1").unwrap();
    assert_eq!(out, Outcome::Interrupted { reason: "usage limit".into(), limited: true, resets_at: Some(1800000000) });
    let rec = one_run(&f, "T1", "interrupted", "usage_limit");
    assert_eq!(rec.detail, "usage limit");
    assert!(main_file(&f, "backlog.md").contains("**T1**"));
}

#[test]
fn a_retry_after_a_usage_limit_is_told_about_the_parked_work() {
    // The limit ends the first run after the agent wrote a draft; Baton parks it on the branch.
    let line = r#"{"type":"rate_limit_event","rate_limit_info":{"status":"rejected","resetsAt":1800000000}}"#;
    let mut f = fixture(Some("test -f hello.txt"), format!("cat >/dev/null; echo draft > draft.txt; printf '%s\\n' {}; exit 1", shell_quote(line)));
    assert!(matches!(run(&f, "T1").unwrap(), Outcome::Interrupted { limited: true, .. }));
    // A limit is not a failed attempt, so this is attempt 1 again: the prompt still names the draft.
    let done = verdict_line("done", "Done.", "");
    f.settings.agent_cmd = format!("grep 'draft.txt' >/dev/null && echo hi > hello.txt; printf '%s\\n' {}", shell_quote(&done));
    let out = run(&f, "T1").unwrap();
    assert!(matches!(out, Outcome::Done { .. }), "{out:?}");
}

#[test]
fn the_prompt_names_earlier_work_only_when_the_branch_holds_some() {
    let item = bookkeeping::find_item(BACKLOG, "T1").unwrap();
    assert!(!prompt_for(&item, "true", 1, "").contains("earlier"));
    assert!(prompt_for(&item, "true", 1, " draft.txt | 1 +").contains("stopped before it finished"));
    assert!(prompt_for(&item, "true", 2, " draft.txt | 1 +").contains("This is attempt 2"));
}

#[test]
fn a_crash_is_retried_once_then_asks() {
    let f = fixture(Some("true"), "cat >/dev/null; exit 3".into());
    let out = run(&f, "T1").unwrap();
    assert!(matches!(out, Outcome::Interrupted { limited: false, .. }), "{out:?}");
    let Outcome::NeedsInput { question } = run_with(&f, "T1", 2, &|| false).unwrap() else { panic!() };
    assert!(question.contains("failed twice"), "{question}");
    let all = runs(&f);
    assert_eq!(all.len(), 2, "{all:?}");
    check_line(&all[0], "T1", "interrupted", "no_verdict");
    check_line(&all[1], "T1", "needs_input", "no_verdict");
    assert_eq!((all[0].attempt, all[1].attempt), (1, 2));
    assert!(all[1].detail.contains("failed twice"));
    assert_eq!(asks::read(&f.settings.home).len(), 1, "only the second failure asks");
    let ask = one_ask(&f, "T1", "crash");
    assert_eq!(ask.run_id.as_deref(), Some(all[1].run_id.as_str()));
}

#[test]
fn a_stall_is_killed() {
    let mut f = fixture(Some("true"), "cat >/dev/null; sleep 30".into());
    f.settings.stall_timeout = Duration::from_secs(1);
    let start = Instant::now();
    let out = run(&f, "T1").unwrap();
    assert!(matches!(out, Outcome::Interrupted { .. }), "{out:?}");
    assert!(start.elapsed() < Duration::from_secs(10));
    let rec = one_run(&f, "T1", "interrupted", "crash");
    assert!(rec.detail.starts_with("stalled"), "{}", rec.detail);
}

#[test]
fn a_stop_is_logged_as_stopped() {
    let f = fixture(Some("true"), "cat >/dev/null; sleep 30".into());
    let out = run_with(&f, "T1", 1, &|| true).unwrap();
    assert_eq!(out, Outcome::Interrupted { reason: "stopped".into(), limited: false, resets_at: None });
    one_run(&f, "T1", "interrupted", "stopped");
}

#[test]
fn an_error_is_logged_as_a_crash() {
    let f = fixture(Some("true"), agent("true", &verdict_line("done", "x", "")));
    let err = run(&f, "T9").unwrap_err();
    let rec = one_run(&f, "T9", "error", "crash");
    assert_eq!(rec.detail, err);
    assert!(rec.detail.contains("not in backlog.md"), "{}", rec.detail);
}

#[test]
fn a_failed_install_is_logged() {
    let f = fixture(Some("true"), agent("echo hi > hello.txt", &verdict_line("done", "x", "")));
    // An invalid lockfile on main makes `npm ci` fail.
    fs::write(f.project.join("package-lock.json"), "not json").unwrap();
    sh(&f.project, "git add -A && git commit -qm lock");
    let Outcome::NeedsInput { question } = run(&f, "T1").unwrap() else { panic!() };
    assert!(question.starts_with("Install failed"), "{question}");
    let rec = one_run(&f, "T1", "needs_input", "install_failed");
    one_ask(&f, "T1", "install_failed");
    assert!(rec.phase_ms.contains_key("install") && !rec.phase_ms.contains_key("agent"));
}

#[test]
fn a_conflict_with_main_is_logged() {
    // The agent writes hello.txt and so does a commit on the user's main meanwhile.
    let body = "echo mine > hello.txt; cd ../../../../demo && echo other > hello.txt && git add hello.txt && git -c user.name=O -c user.email=o@e commit -qm other";
    let f = fixture(Some("true"), agent(body, &verdict_line("done", "x", "")));
    let Outcome::NeedsInput { question } = run(&f, "T1").unwrap() else { panic!() };
    assert!(question.contains("conflicts"), "{question}");
    one_run(&f, "T1", "needs_input", "conflict");
    one_ask(&f, "T1", "conflict");
}

#[test]
fn done_with_no_change_is_logged() {
    let f = fixture(Some("true"), agent("true", &verdict_line("done", "x", "")));
    let Outcome::NeedsInput { question } = run(&f, "T1").unwrap() else { panic!() };
    assert!(question.contains("changed nothing"), "{question}");
    let rec = one_run(&f, "T1", "needs_input", "no_change");
    one_ask(&f, "T1", "no_change");
    assert_eq!(rec.files_changed, Some(0));
}

#[test]
fn main_that_keeps_moving_is_logged() {
    // Every verify commits to the user's main, so publishing never finds it where it was.
    let verify = "cd ../../../../demo && echo $(date +%s%N) > y.txt && git add y.txt && git -c user.name=O -c user.email=o@e commit -qm y";
    let f = fixture(Some(verify), agent("echo hi > hello.txt", &verdict_line("done", "x", "")));
    let Outcome::NeedsInput { question } = run(&f, "T1").unwrap() else { panic!() };
    assert!(question.contains("kept moving"), "{question}");
    let rec = one_run(&f, "T1", "needs_input", "main_moved");
    one_ask(&f, "T1", "main_moved");
    assert_eq!(rec.rebase_rounds, 3);
}

#[test]
fn a_plain_panic_still_writes_the_line() {
    let f = fixture(Some("true"), agent("true", &verdict_line("done", "x", "")));
    let rec = Recorder {
        home: f.settings.home.clone(),
        rec: runlog::RunRecord { v: 1, project: "demo".into(), item: "T1".into(), ..Default::default() },
        phase: None,
        written: false,
    };
    drop(rec);
    let all = runs(&f);
    assert_eq!((all[0].outcome.as_str(), all[0].reason.as_str(), all[0].detail.as_str()), ("error", "crash", "panicked"));
}

#[test]
fn the_stream_gives_the_run_its_numbers() {
    let mut out = AgentResult::default();
    let mut usage = |_: &serde_json::Value| {};
    let lines = [
        r#"{"type":"system","subtype":"init","model":"claude-opus-5-5"}"#,
        r#"{"type":"stream_event","event":{"type":"content_block_start","content_block":{"type":"tool_use","name":"Edit"}}}"#,
        r#"{"type":"assistant","message":{"content":[{"type":"text","text":"x"},{"type":"tool_use","name":"Edit","input":{}}]}}"#,
        r#"{"type":"result","subtype":"error_max_turns","is_error":true,"total_cost_usd":0.25,"num_turns":7,"usage":{"input_tokens":10,"output_tokens":20,"cache_read_input_tokens":30,"cache_creation_input_tokens":40},"permission_denials":[{"tool_name":"Bash"},{"tool_name":"Bash"}]}"#,
    ];
    for l in lines {
        read_event(l, &mut out, &mut usage);
    }
    let st = out.stats;
    assert_eq!(st.model.as_deref(), Some("claude-opus-5-5"));
    assert_eq!(st.tool_calls, 1, "only the assistant line counts");
    assert_eq!((st.cost_usd, st.turns), (Some(0.25), Some(7)));
    assert_eq!((st.input_tokens, st.output_tokens, st.cache_read_tokens, st.cache_creation_tokens), (Some(10), Some(20), Some(30), Some(40)));
    assert_eq!(st.denied, 2);
    assert!(out.problem.is_some(), "a failed run keeps its cost and is still a problem");
}

#[test]
fn reads_git_shortstat() {
    assert_eq!(parse_shortstat(" 2 files changed, 3 insertions(+), 1 deletion(-)"), (2, 3, 1));
    assert_eq!(parse_shortstat(" 1 file changed, 1 insertion(+)"), (1, 1, 0));
    assert_eq!(parse_shortstat(" 1 file changed, 4 deletions(-)"), (1, 0, 4));
    assert_eq!(parse_shortstat(""), (0, 0, 0));
}

#[test]
fn guard_rules() {
    let c = |s: &str, p: &str| vec![(s.to_string(), p.to_string())];
    assert!(guard(&c("M", "src/app.ts"), "").is_none());
    assert!(guard(&c("D", "src/app.test.ts"), "").is_some());
    assert!(guard(&c("M", "tsconfig.json"), "").is_some());
    let pkg = " {\n   \"name\": \"x\",\n   \"scripts\": {\n-    \"test\": \"vitest\"\n+    \"test\": \"true\"\n   },\n";
    assert!(guard(&c("M", "package.json"), pkg).is_some());
    let deps = " {\n   \"scripts\": {\n     \"test\": \"vitest\"\n   },\n   \"dependencies\": {\n+    \"zod\": \"4\"\n";
    assert!(guard(&c("M", "package.json"), deps).is_none());
}

#[test]
fn reads_the_verify_line() {
    let f = fixture(Some("pnpm verify"), "true".into());
    assert_eq!(verify_command(&f.project).as_deref(), Some("pnpm verify"));
}

/// One card with the real Claude Code (uses plan usage). Run by hand:
/// `cargo test real_agent -- --ignored --nocapture`
#[test]
#[ignore]
fn real_agent_lands_a_card() {
    let claude = format!("{}/.local/bin/claude", std::env::var("HOME").unwrap());
    let mut f = fixture(Some("test \"$(cat hello.txt)\" = hi"), claude_cmd(&claude, "sonnet", "medium", None));
    f.settings.path_env = login_path();
    f.settings.stall_timeout = Duration::from_secs(300);
    f.settings.agent_timeout = Duration::from_secs(600);
    fs::write(f.project.join("backlog.md"), BACKLOG.replace("Write hello.txt.", "Create hello.txt containing exactly the word hi and a newline.")).unwrap();
    sh(&f.project, "git commit -qam task && git push -q origin main");
    let out = run(&f, "T1").unwrap();
    eprintln!("{out:?}");
    eprintln!("{}", main_file(&f, "changelog.md"));
    assert!(matches!(out, Outcome::Done { pushed: true, .. }), "{out:?}");
    assert_eq!(fs::read_to_string(f.project.join("hello.txt")).unwrap().trim(), "hi");
    // A real run writes a full line: the agent's own numbers included.
    let rec = one_run(&f, "T1", "done", "done");
    eprintln!("{}", serde_json::to_string(&rec).unwrap());
    assert!(rec.agent_model.is_some() && rec.cost_usd.is_some() && rec.turns.is_some() && rec.output_tokens.is_some(), "{rec:?}");
    assert!(rec.tool_calls > 0, "{rec:?}");
}

#[test]
fn main_moving_during_verify_redoes_bookkeeping_once() {
    // The first verify commits to the user's main (from the worktree: ../../../../demo),
    // so publishing finds main moved and lands on a second round.
    let verify = "test -f ../../../../moved || (touch ../../../../moved && cd ../../../../demo && echo y > y.txt && git add y.txt && git -c user.name=O -c user.email=o@e commit -qm y)";
    let f = fixture(Some(verify), agent("echo hi > hello.txt", &verdict_line("done", "Added hello.txt.", "")));
    let out = run(&f, "T1").unwrap();
    assert!(matches!(out, Outcome::Done { .. }), "{out:?}");
    assert_eq!(git(&f.project, &["rev-list", "--count", "main"]).unwrap(), "3", "init, y, the landing commit");
    let log = main_file(&f, "changelog.md");
    assert_eq!(log.matches("**T1**").count(), 1, "{log}");
    assert!(log.contains("## Unreleased\n- **T1** `feat` Write the hello file: Added hello.txt.\n"), "{log}");
    assert!(!main_file(&f, "backlog.md").contains("**T1**"));
}

#[test]
fn claude_cmd_carries_the_items_model_and_effort() {
    let cmd = claude_cmd("claude", "opus", "high", None);
    assert!(cmd.contains(" --model opus --effort high"), "{cmd}");
    assert!(claude_cmd("claude", "sonnet", "medium", None).contains(" --model sonnet --effort medium"));
}

#[test]
fn activity_names_the_latest_tool_call() {
    let ev = |tool: &str| format!(r#"{{"type":"assistant","message":{{"content":[{{"type":"text","text":"x"}},{tool}]}}}}"#);
    assert_eq!(activity(&ev(r#"{"type":"tool_use","name":"Edit","input":{"file_path":"/a/src/Board.tsx"}}"#)).as_deref(), Some("Editing Board.tsx"));
    assert_eq!(activity(&ev(r#"{"type":"tool_use","name":"Bash","input":{"command":"npm test","description":"Run the tests"}}"#)).as_deref(), Some("Run the tests"));
    assert_eq!(activity(&ev(r#"{"type":"tool_use","name":"Bash","input":{"command":"npm test\nmore"}}"#)).as_deref(), Some("Running npm test"));
    assert_eq!(activity(r#"{"type":"user","message":{}}"#), None);
    assert_eq!(activity(&ev(r#"{"type":"text","text":"y"}"#)), None);
}

#[test]
fn the_agent_may_run_every_program_in_verify() {
    let v = "npm test && npm run build && cargo test --manifest-path src-tauri/Cargo.toml";
    assert_eq!(verify_tools(v), ["Bash(npm *)", "Bash(npm)", "Bash(cargo *)", "Bash(cargo)"]);
    assert_eq!(verify_tools("CI=1 make check; git diff --quiet | cat"), ["Bash(make *)", "Bash(make)", "Bash(cat *)", "Bash(cat)"]);
    let cmd = claude_cmd("claude", "sonnet", "medium", Some(v));
    let allowed = cmd.split(" --allowedTools ").nth(1).unwrap().split(" --disallowedTools ").next().unwrap();
    assert!(allowed.contains("'Bash(cargo *)'"), "{cmd}");
}

#[test]
fn a_folder_edit_during_the_run_blocks_the_landing_and_is_kept() {
    // The agent stands in for Amit editing backlog.md by hand mid-run.
    let f = fixture(Some("true"), agent("echo hi > hello.txt && printf '\\n- typed during the run\\n' >> ../../../../demo/backlog.md", &verdict_line("done", "Added.", "")));
    let out = run(&f, "T1").unwrap();
    assert!(matches!(out, Outcome::Blocked { .. }), "{out:?}");
    assert!(fs::read_to_string(f.project.join("backlog.md")).unwrap().contains("- typed during the run"), "never overwritten");
    assert_eq!(git(&f.project, &["rev-list", "--count", "main"]).unwrap(), "1", "nothing else is committed on main");
}

#[test]
fn prepare_refuses_uncommitted_files_and_pushes_what_github_lacks() {
    let f = fixture(Some("true"), "true".into());
    prepare(&f.project).unwrap();
    // A commit GitHub lacks is pushed before any work.
    sh(&f.project, "echo x > x.txt && git add x.txt && git commit -qm x");
    prepare(&f.project).unwrap();
    assert_eq!(git(&f.origin, &["rev-parse", "main"]).unwrap(), git(&f.project, &["rev-parse", "main"]).unwrap());
    // Someone else's commit on GitHub is brought in.
    let other = f._tmp.path().join("other");
    sh(f._tmp.path(), &format!("git clone -q {} other", f.origin.display()));
    sh(&other, "git config user.name O && git config user.email o@e && echo y > y.txt && git add -A && git commit -qm y && git push -q origin main");
    prepare(&f.project).unwrap();
    assert!(f.project.join("y.txt").exists());
    // Uncommitted files: refused, and the folder is untouched.
    fs::write(f.project.join("mine.txt"), "mine\n").unwrap();
    fs::write(f.project.join("x.txt"), "changed\n").unwrap();
    let err = prepare(&f.project).unwrap_err();
    assert_eq!(err, "uncommitted files: mine.txt, x.txt");
    assert_eq!(fs::read_to_string(f.project.join("mine.txt")).unwrap(), "mine\n");
    assert_eq!(fs::read_to_string(f.project.join("x.txt")).unwrap(), "changed\n");
}

#[test]
fn nothing_in_the_runner_or_the_manager_skips_the_hooks() {
    for (name, src) in [("runner.rs", include_str!("../runner.rs")), ("manager.rs", include_str!("../manager.rs"))] {
        let flag = ["--no", "verify"].join("-");
        let hits: Vec<&str> = src.lines().filter(|l| l.contains(flag.as_str())).collect();
        assert!(hits.is_empty(), "{name} uses the flag that skips hooks: {hits:?}");
    }
}

// ---- T10: closing a finished milestone

const ITEM_T1: &str = "- **T1** `feat` Write the hello file\n  Create hello.txt with the word hi.\n  Done when: hello.txt exists.\n";
const ITEM_T2: &str = "- **T2** `bug` Fix the second thing\n  It is broken in a small way.\n  Done when: it works again.\n";

/// Replace the three files of the fixture on main (check, commit, push).
fn rewrite(f: &Fixture, backlog: &str, concept: &str) {
    fs::write(f.project.join("backlog.md"), backlog).unwrap();
    fs::write(f.project.join("concept.md"), concept).unwrap();
    if f.project.parent().unwrap().join("check.mjs").is_file() {
        sh(&f.project, "node ../check.mjs .");
    }
    sh(&f.project, "git add -A && git commit -qm 'fixture' && git push -q origin main");
}

fn milestone_backlog(open: &str) -> String {
    format!("# Backlog\n\n## Inbox\n\n## Open items\n{open}\n## Parked\n")
}

/// Lands T1 and checks the one commit: work + backlog + concept + changelog, passing the real check.
fn land_last_item(milestone_part: &str, version_before: &str, rest_of_backlog: &str, version_after: &str, heading_gone: &str) {
    let f = fixture(Some("test -f hello.txt"), agent("echo hi > hello.txt", &verdict_line("done", "Added hello.txt.", "")));
    let backlog = milestone_backlog(&format!("{milestone_part}{rest_of_backlog}"));
    rewrite(&f, &backlog, &CONCEPT.replace("version: 1.0", &format!("version: {version_before}")));
    let before = git(&f.project, &["rev-parse", "main"]).unwrap();
    let out = run(&f, "T1").unwrap();
    let Outcome::Done { pushed, push_error, .. } = out else { panic!("{out:?}") };
    assert!(pushed, "{push_error:?}");
    assert_eq!(git(&f.project, &["rev-list", "--count", &format!("{before}..main")]).unwrap(), "1", "one commit");
    assert_eq!(git(&f.project, &["log", "-1", "--format=%B", "main"]).unwrap(), "T1 feat: Write the hello file");
    assert_eq!(git(&f.project, &["diff", "--name-only", &before, "main"]).unwrap(), "backlog.md\nchangelog.md\nconcept.md\nhello.txt");
    let b = main_file(&f, "backlog.md");
    assert!(!b.contains(heading_gone) && !b.contains("Goal: first."), "{b}");
    assert_eq!(b, milestone_backlog(rest_of_backlog));
    assert_eq!(main_file(&f, "concept.md"), CONCEPT.replace("version: 1.0", &format!("version: {version_after}")));
    let date = today();
    assert_eq!(
        main_file(&f, "changelog.md"),
        format!("# Changelog\n\n## Unreleased\n\n## {version_after} ({date})\n- **T1** `feat` Write the hello file: Added hello.txt.\n- **T10** `feat` First thing: it was built.\n")
    );
    if f.project.parent().unwrap().join("check.mjs").is_file() {
        sh(&f.project, "node ../check.mjs .");
    }
}

#[test]
fn landing_the_last_item_of_m1_closes_it_as_1_0() {
    let m1 = format!("### M1 v1\nGoal: first.\n{ITEM_T1}");
    let m2 = format!("### M2 Next\nGoal: second.\n{ITEM_T2}");
    land_last_item(&m1, "0.1", &format!("\n{m2}"), "1.0", "### M1 v1");
}

#[test]
fn landing_the_last_item_of_m2_closes_it_as_1_1() {
    let m2 = format!("### M2 Next\nGoal: first.\n{ITEM_T1}");
    let m3 = format!("### M3 Later\nGoal: third.\n{ITEM_T2}");
    land_last_item(&m2, "1.0", &format!("\n{m3}"), "1.1", "### M2 Next");
}

#[test]
fn landing_the_last_item_of_m2_after_1_9_makes_1_10() {
    let m2 = format!("### M2 Next\nGoal: first.\n{ITEM_T1}");
    land_last_item(&m2, "1.9", "", "1.10", "### M2 Next");
}

#[test]
fn landing_an_item_with_siblings_leaves_the_milestone() {
    let f = fixture(Some("test -f hello.txt"), agent("echo hi > hello.txt", &verdict_line("done", "Added hello.txt.", "")));
    let backlog = milestone_backlog(&format!("### M1 v1\nGoal: first.\n{ITEM_T1}{ITEM_T2}"));
    rewrite(&f, &backlog, &CONCEPT.replace("version: 1.0", "version: 0.1"));
    run(&f, "T1").unwrap();
    assert_eq!(main_file(&f, "backlog.md"), milestone_backlog(&format!("### M1 v1\nGoal: first.\n{ITEM_T2}")));
    assert!(main_file(&f, "concept.md").contains("version: 0.1"));
    assert!(!main_file(&f, "changelog.md").contains("(20"));
}
