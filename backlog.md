# Baton: backlog
What is left to do. This is a tool (develop.md section 9): a finished item leaves the backlog and gets one line in `changelog.md`.

Key: **B** board, **R** runner (from `docs/runner-design.md` section 8), **U** usage and several projects, **D** design pass (UX and UI).

## Inbox
- Done column and Done counter skip changelog lines that have no ID or bold title (29 of Baton's own 45 lines).
- Items at once is tested with fake agents only: run it once with real Claude sessions (two items in flight, then Stop now, a usage hold, and two Blocked items).
- With a free item slot and nothing to pick, the project loop asks git every 2 seconds; make it wait for a backlog change instead.

## Open items

### Design pass
Work in this order: D1 decides what the rest fixes, and D5 polishes only what is final. Skills are in `~/Personal/SharedContext/Skills/`.

## Needs input

- [ ] **D2** `ux` Design every state of each screen
  Run `raphaelsalaja/states`: no projects, empty board, loading, runner failed, blocked and paused projects, a backlog that fails to parse, a file changed outside Baton, a long list.
  Done when each state has a designed view and was seen in the app.
  - Question: All states are built and tests and build pass, but this run couldn't open the app to see them. Can you open Baton and check them (for example, an empty develop folder, a backlog.md with no ## sections, a run that fails, and a blocked project), then say if D2 is done? Options: Seen in the app, mark D2 done / Seen, but these states need changes: … / Mark it done without checking.

## Parked
- Replace `map.html`: ideas, research and develop in one app. After usage and several projects work.
