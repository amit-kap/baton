# Backlog

## Inbox

## Open items

### M1 v1
Goal: I can see each project in `Develop/` as a board, press Start, and agents build its open items as `../AGENTS.md` says, while my Claude usage limits stay visible.
- **T5** `feat` Find projects in Develop
  Baton looks for top-level folders of `~/Personal/Projects` whose `concept.md` says `status: develop`, so it finds none now. Every folder in `Develop/` with the six files is a project; name, version and repo come from the new header.
  Done when: Baton lists every project in `Develop/`, with its version and build ("Duet 1.0 (build 148)").
- **T6** `feat` Parse and write the new backlog
  Read and write the three sections, `- **T12**` items with their body and `Done when:`, `### M<n>` headings with `Goal:`, and the changelog's `## Unreleased` and version headings with `dropped` lines. New IDs are `T` plus one more than the highest in both files.
  Done when: every project's backlog shows without loss, and a backlog Baton writes passes `node ../check.mjs`.
- **T7** `feat` Questions stay on the item
  An item that needs Amit keeps its place and gets `Question:`; his reply is written as `Answer:` under it. The Needs you column shows items whose last question has no answer, and Running comes from the runner, not from the file.
  Done when: answering in the app writes `Answer:` on the item, and the item can run again without moving.
- **T8** `feat` Inbox actions as Backlog commits
  Add note, Open, Open in a milestone, Park, Drop and Answer each make one `Backlog: <action> T12` commit, pushed at once; Drop also writes the `dropped` line. The AI triage of raw notes goes.
  Done when: each action makes its commit on `main`, the check passes and it is pushed.
- **T9** `feat` Runner follows the run procedure
  Take the first open item with no open question (items with no milestone first, only T1 until it lands), one at a time per project. Land it as one `T9 bug: Title` commit with the backlog and changelog edits; after three failed rounds push `item/T9` and write the question. Never use `--no-verify`; stop when `main` is not clean and level. End each run with the report.
  Done when: a fixture run lands one item as one commit that passes the check, and a failing item leaves a pushed `item/T` branch and a question.
- **T10** `feat` Close a finished milestone
  When no item is left under a milestone, the same commit removes its heading and goal line, raises the version in `concept.md` (1.0 after M1, then 0.1 more) and turns `## Unreleased` into `## <version> (<date>)`.
  Done when: landing the last item of a fixture milestone makes that one commit, and the check passes.

## Parked
