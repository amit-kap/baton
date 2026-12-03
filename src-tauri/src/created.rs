//! When each card was created.
//!
//! Two sources, by key: an item's ID (`C31`), or `note:<text>` for a raw
//! Inbox note (its first line, without the bullet).
//! 1. Git: the first commit in `backlog.md`'s history that added a line with
//!    that key. One `git log -p` pass for the whole file.
//! 2. Baton's own records (`<home>/created/<project>.json`), written when a
//!    note is added or triaged in Baton. These win: they are exact and they
//!    exist before anything is committed.
use std::collections::HashMap;
use std::path::Path;
use std::process::Command;

pub type Created = HashMap<String, i64>;

/// The key of one backlog line: `Some("C31")`, `Some("note:text")`, or None
/// when the line is not an item.
pub fn key_of(line: &str) -> Option<String> {
    let t = line.trim_start();
    let rest = t.strip_prefix("- ").or_else(|| t.strip_prefix("* ")).or_else(|| t.strip_prefix("+ "))?;
    let rest = ["[ ] ", "[x] ", "[X] "].iter().find_map(|c| rest.strip_prefix(c)).unwrap_or(rest);
    if let Some(r) = rest.strip_prefix("**") {
        if let Some(end) = r.find("**") {
            let id = &r[..end];
            if crate::bookkeeping::is_id(id) {
                return Some(id.to_string());
            }
        }
    }
    let text = rest.trim();
    (!text.is_empty()).then(|| format!("note:{text}"))
}

/// Read `git log -p` output (oldest first, each commit headed by `\x1e<unix time>`).
pub fn parse_log(log: &str) -> Created {
    let mut out = Created::new();
    let mut at: Option<i64> = None;
    for line in log.lines() {
        if let Some(ts) = line.strip_prefix('\x1e') {
            at = ts.trim().parse().ok();
            continue;
        }
        let (Some(ts), Some(added)) = (at, line.strip_prefix('+')) else { continue };
        if added.starts_with("++") {
            continue; // the `+++ b/backlog.md` header
        }
        // Top-level items only: a continuation line is not a card.
        if added.starts_with(' ') || added.starts_with('\t') {
            continue;
        }
        if let Some(k) = key_of(added) {
            out.entry(k).or_insert(ts);
        }
    }
    out
}

pub fn from_git(project: &Path) -> Created {
    let out = Command::new("git")
        .arg("-C")
        .arg(project)
        .args(["log", "--reverse", "--format=%x1e%ct", "-p", "--unified=0", "--no-color", "--no-ext-diff", "--", "backlog.md"])
        .output();
    match out {
        Ok(o) if o.status.success() => parse_log(&String::from_utf8_lossy(&o.stdout)),
        _ => Created::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys() {
        assert_eq!(key_of("- [ ] **C31** `feat` Ungroup a frame").as_deref(), Some("C31"));
        assert_eq!(key_of("- add an option to ungroup").as_deref(), Some("note:add an option to ungroup"));
        assert_eq!(key_of("- **Clinic merged** `ux` x").as_deref(), Some("note:**Clinic merged** `ux` x"));
        assert_eq!(key_of("## Inbox"), None);
        assert_eq!(key_of("-"), None);
    }

    #[test]
    fn first_commit_wins_and_bodies_are_skipped() {
        let log = "\x1e100\n\ndiff --git a/backlog.md b/backlog.md\n+++ b/backlog.md\n@@ -1,0 +2 @@\n+- [ ] **A1** `feat` One\n+  body line\n+- raw note\n\
                   \x1e200\n+++ b/backlog.md\n@@ -2 +2,2 @@\n-- [ ] **A1** `feat` One\n+- [ ] **A1** `feat` One, reworded\n+- [ ] **A2** `bug` Two\n";
        let c = parse_log(log);
        assert_eq!(c.get("A1"), Some(&100));
        assert_eq!(c.get("A2"), Some(&200));
        assert_eq!(c.get("note:raw note"), Some(&100));
        assert_eq!(c.len(), 3);
    }

    #[test]
    fn reads_a_real_repo() {
        let tmp = tempfile::tempdir().unwrap();
        let d = tmp.path();
        let sh = |c: &str| assert!(Command::new("/bin/sh").args(["-c", c]).current_dir(d).status().unwrap().success(), "{c}");
        sh("git init -q && git config user.name T && git config user.email t@t");
        sh("printf '## Inbox\\n\\n- first note\\n' > backlog.md && git add -A && GIT_COMMITTER_DATE='2026-01-01T10:00:00Z' git commit -qm a");
        sh("printf '## Inbox\\n\\n- first note\\n\\n## Open items\\n\\n- [ ] **B1** `feat` X\\n' > backlog.md && git add -A && GIT_COMMITTER_DATE='2026-01-02T10:00:00Z' git commit -qm b");
        let c = from_git(d);
        assert_eq!(c.get("note:first note"), Some(&1767261600));
        assert_eq!(c.get("B1"), Some(&1767348000));
    }
}
