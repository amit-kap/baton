# Changelog

## Unreleased

## 1.0 (2026-12-10)
- **T10** `feat` Close a finished milestone: landing or dropping the last item of a milestone removes its heading, raises the version (1.0 after M1, then 0.1 more) and dates the changelog in the same commit.
- **T9** `feat` Runner follows the run procedure: one item at a time per project in file order with T1 first, one checked `T9 bug: Title` commit per item, `item/T9` branches and a `Backlog: question on T9` commit after three fix rounds, a refusal on uncommitted files, and a run report at the end.
- **T8** `feat` Inbox actions as Backlog commits: add, open, open in a milestone, park, drop, answer and edit each make one checked `Backlog:` commit, pushed at once; drop writes its `dropped` line and the AI triage is gone.
- **T7** `feat` Questions stay on the item: an answer in the app is written as `Answer:` under the last question, the item keeps its place and can run again, and the board shows these items as Needs you.
- **T6** `feat` Parse and write the new backlog: the board and the runner read and write the three sections, `T` IDs, milestone headings with goals and the new changelog headings, and every writer passes the check on all eight projects.
- **T5** `feat` Find projects in Develop: Baton lists every folder in `Develop/` that holds the six files and shows "<version> (build <n>)" next to the name.
- **T4** dropped: split into T5 to T10 under M1 v1.
- **T3** dropped: cleared from Parked when the backlog was reset to the new process.
- **T2** dropped: answered by T5 to T10, which are what is left for v1.
- **T1** `chore` Set up the project: done before the move to this layout, with Tauri 2, React, TypeScript and `npm test && npm run build && cargo test --manifest-path src-tauri/Cargo.toml` as the check.
