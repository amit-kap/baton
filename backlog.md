# Baton: backlog
What is left to do. This is a tool (develop.md section 9): a finished item leaves the backlog and gets one line in `changelog.md`.

Key: **B** board, **R** runner (from `docs/runner-design.md` section 8), **U** usage and several projects, **D** design pass (UX and UI).

## Inbox

## Open items

### Design pass
Work in this order: D1 decides what the rest fixes, and D5 polishes only what is final. Skills are in `~/Personal/SharedContext/Skills/`.

## Needs input

- [ ] **D2** `ux` Design every state of each screen
  Run `raphaelsalaja/states`: no projects, empty board, loading, runner failed, blocked and paused projects, a backlog that fails to parse, a file changed outside Baton, a long list.
  Done when each state has a designed view and was seen in the app.
  - Question: All states are built and tests and build pass, but this run couldn't open the app to see them. Can you open Baton and check them (for example, an empty develop folder, a backlog.md with no ## sections, a run that fails, and a blocked project), then say if D2 is done? Options: Seen in the app, mark D2 done / Seen, but these states need changes: … / Mark it done without checking.
- [ ] **D6** `ax` Write the design rules down
  Run `ui-skills/create-design-md` to write `DESIGN.md` from the finished UI, and point `AGENTS.md` at it, so later agents keep the same look.
  Done when `DESIGN.md` exists and `AGENTS.md` links it.
  - Question: this change touches the checks: AGENTS.md. Merge it by hand if that is intended.

## Parked
- Replace `map.html`: ideas, research and develop in one app. After usage and several projects work.
