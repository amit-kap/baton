# Backlog

## Inbox
- **T11** `chore` One version bump on milestone close
  When the runner closes a milestone it also writes `MAJOR.MINOR.0` into `package.json`, `Cargo.toml` and the lockfiles; a close from a board action does not. The process keeps the version in `concept.md` only.
  Done when: both paths change the same files, and Amit has said whether manifests follow `concept.md`.
- **T12** `chore` Move dev fixtures to the new layout
  `fixtures/projects/{baton,duet,not-develop}`, used for `tauri dev` with `BATON_PROJECTS_ROOT`, still hold the old backlog format.
  Done when: a dev run on the fixtures shows their boards and `node ../check.mjs` passes on each fixture project.
- **T13** `chore` Run the real-session tests once
  The ignored tests that start real Claude sessions (R8, `real_agent_lands_a_card`, `real_sessions_one_item_at_a_time`) were not run after T9, because they spend usage.
  Done when: each passes once on a real session.

## Open items

## Parked
