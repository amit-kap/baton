# Baton: backlog
What is left to do. The format and the rules are in `~/Personal/Projects/_process/develop.md`.

Key: **B** board, **R** runner (from `docs/runner-design.md` section 8), **U** usage and several projects, **D** design pass (UX and UI), **L** run log and stats (built by hand, not in this backlog; done, see the changelog).

## Inbox

## Open items

### Design pass
### Runner
- [ ] **R8** `chore` Test items at once with real sessions
  Items at once is tested with fake agents only. Run it once with real Claude sessions: two items in flight, then Stop now, a usage hold, and two Blocked items. Done when each case behaves as `docs/runner-design.md` says, or the gaps are in the Inbox.
- [ ] **R9** `bug` Wait for a backlog change when idle
  With a free item slot and nothing to pick, the project loop asks git every 2 seconds (`LOOK_AGAIN` in `src-tauri/src/manager.rs`). Make it wait for a change to `backlog.md` instead. Done when an idle loop runs no git commands until the backlog changes.

## In progress

## Needs input

## Parked
- Replace `map.html`: ideas, research and develop in one app. After usage and several projects work.

## Milestones
