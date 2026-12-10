//! The backlog actions Amit has in the app (develop process, section 4): add a
//! note, open, open in a milestone, park, drop and answer. Each is one commit on
//! `main`, `Backlog: <action> T12`, pushed at once (`runner::backlog_action`).

use crate::bookkeeping::{self, Place};
use crate::runner::{self, FileEdit, Landed};
use serde::Deserialize;
use std::path::Path;

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Action {
    #[serde(rename_all = "camelCase")]
    Add { item_type: String, title: String, body: String, done_when: String },
    Open { id: String },
    #[serde(rename_all = "camelCase")]
    OpenIn { id: String, milestone: String },
    Park { id: String },
    Drop { id: String, reason: String },
    Answer { id: String, answer: String },
}

fn place(backlog: &str, id: &str) -> Result<Place, String> {
    bookkeeping::where_is(backlog, id).map(|(p, _)| p).ok_or_else(|| format!("{id} is not on the board"))
}

/// A dropped item's changelog line: `- **T15** dropped: why.`
fn dropped_line(id: &str, reason: &str) -> Result<String, String> {
    let why = reason.split_whitespace().collect::<Vec<_>>().join(" ");
    if why.is_empty() {
        return Err("say why it is dropped".into());
    }
    let why = if why.ends_with(['.', '!', '?']) { why } else { format!("{why}.") };
    Ok(format!("- **{id}** dropped: {why}"))
}

/// The new files and the commit message for an action on the current files.
pub fn edit_for(action: &Action, backlog: &str, changelog: &str, concept: &str) -> Result<FileEdit, String> {
    let edit = edit_without_close(action, backlog, changelog)?;
    Ok(close_milestones(edit, changelog, concept))
}

/// A milestone this action left empty is closed in the same commit (develop
/// process, section 7): heading and goal out, version up, changelog released.
fn close_milestones(mut edit: FileEdit, old_changelog: &str, concept: &str) -> FileEdit {
    let log = edit.changelog.clone().unwrap_or_else(|| old_changelog.to_string());
    if let Some((backlog, changelog, concept)) = bookkeeping::close_empty_milestones(&edit.backlog, &log, concept, &runner::today()) {
        edit.backlog = backlog;
        edit.changelog = Some(changelog);
        edit.concept = Some(concept);
    }
    edit
}

fn edit_without_close(action: &Action, backlog: &str, changelog: &str) -> Result<FileEdit, String> {
    let only = |backlog: String, message: String| FileEdit { backlog, changelog: None, concept: None, message };
    match action {
        Action::Add { item_type, title, body, done_when } => {
            let (next, id) = bookkeeping::add_inbox_item(backlog, changelog, item_type, title, body, done_when)?;
            Ok(only(next, format!("Backlog: add {id}")))
        }
        Action::Open { id } => {
            if place(backlog, id)? == Place::Open {
                return Err(format!("{id} is already in Open items"));
            }
            Ok(only(bookkeeping::move_item(backlog, id, "Open items")?, format!("Backlog: open {id}")))
        }
        Action::OpenIn { id, milestone } => {
            if place(backlog, id)? == Place::Open {
                return Err(format!("{id} is already in Open items"));
            }
            let next = bookkeeping::move_item_to_milestone(backlog, id, milestone)?;
            Ok(only(next, format!("Backlog: open {id} in {}", milestone.trim())))
        }
        Action::Park { id } => {
            if place(backlog, id)? == Place::Parked {
                return Err(format!("{id} is already parked"));
            }
            Ok(only(bookkeeping::move_item(backlog, id, "Parked")?, format!("Backlog: park {id}")))
        }
        Action::Drop { id, reason } => {
            let line = dropped_line(id, reason)?;
            Ok(FileEdit {
                backlog: bookkeeping::remove_item(backlog, id)?,
                changelog: Some(bookkeeping::add_changelog_line(changelog, &line)),
                concept: None,
                message: format!("Backlog: drop {id}"),
            })
        }
        Action::Answer { id, answer } => Ok(only(bookkeeping::answer_item(backlog, id, answer)?, format!("Backlog: answer {id}"))),
    }
}

/// Make one action's commit on `main` and push it.
pub fn run(project: &Path, action: &Action) -> Result<Landed, String> {
    runner::backlog_action(project, |backlog, changelog, concept| edit_for(action, backlog, changelog, concept))
}

#[cfg(test)]
mod tests;
