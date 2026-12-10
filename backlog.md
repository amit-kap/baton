# Backlog

## Inbox

## Open items

### M1 v1
Goal: I can see each project in `Develop/` as a board, press Start, and agents build its open items as `../AGENTS.md` says, while my Claude usage limits stay visible.
- **T9** `feat` Runner follows the run procedure
  Take the first open item with no open question (items with no milestone first, only T1 until it lands), one at a time per project. Land it as one `T9 bug: Title` commit with the backlog and changelog edits; after three failed rounds push `item/T9` and write the question. Never use `--no-verify`; stop when `main` is not clean and level. End each run with the report.
  Done when: a fixture run lands one item as one commit that passes the check, and a failing item leaves a pushed `item/T` branch and a question.
- **T10** `feat` Close a finished milestone
  When no item is left under a milestone, the same commit removes its heading and goal line, raises the version in `concept.md` (1.0 after M1, then 0.1 more) and turns `## Unreleased` into `## <version> (<date>)`.
  Done when: landing the last item of a fixture milestone makes that one commit, and the check passes.

## Parked
