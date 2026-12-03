# Baton: backlog
What is left to do. This is a tool (develop.md section 9): a finished item is simply removed; git history is the record.

Key: **B** board, **R** runner (from `docs/runner-design.md` section 8), **U** usage and several projects.

## Inbox

## Open items

### Board (v0.1)
- [ ] **B1** `feat` The board for one project: pick a develop project from `~/Personal/Projects`, show its `backlog.md` as columns Inbox | Open | WIP | Done | Needs input (Done = the latest `changelog.md` lines). Add a card to Inbox, drag between columns, edit a card's text; every change writes `backlog.md` and keeps its format (sections, `- [ ] **ID** \`type\` text`). Reloads when the file changes on disk.
- [ ] **B2** `feat` Project list: every develop project with its concept header (kind, phase, version, next, open), Running/Paused badge placeholder.

### Runner (v0.2)
- [ ] **R1** `chore` Spike, half a day: settle the UNVERIFIED points in `docs/runner-design.md` (stream-json verdict, rate-limit events, `/usage` in `-p`).
- [ ] **R2** `feat` Run one card end to end: worktree, install, agent, verdict, runner verify, squash-merge, push (build order steps 2–4, 8).
- [ ] **R3** `feat` Start / Pause per project, Needs input with answers, state file and recovery (steps 5–6).

### Usage and several projects (v0.3)
- [ ] **U1** `feat` Usage bars and the hold policy near a limit; several projects in parallel with a max-parallel setting (steps 7, 9).

## Parked
- Replace `map.html`: ideas, research and develop in one app. After v0.3.
