# Baton: backlog
What is left to do. This is a tool (develop.md section 9): a finished item is simply removed; git history is the record.

Key: **B** board, **R** runner (from `docs/runner-design.md` section 8), **U** usage and several projects.

## Inbox

- always show ‘+’ button in inbox col

## Open items

- [ ] **A1** `feat` Sort the projects sidebar
  Let the user sort the projects sidebar A-Z, by last updated, by open items, or by status.
  - Question: The shell denied `npm test && npm run build && cargo test`, so nothing is verified. Can you run it (or allow it) and re-run this item? Options: Run the verify command yourself and mark done if it passes / Allow npm and cargo commands and re-run this item.
- [ ] **A2** `ux` New inbox item opens modal, not inline
  A new inbox item opens the modal.
  It should not open inline in the column.
  - Question: The agent could not finish: Bash approval was denied, so I couldn't run `npm test && npm run build && cargo test`. The code is edited (Board.tsx and CardDialog.tsx): the Inbox + button now opens a "new" modal with Title, Body, Add and Cancel, and the inline textarea is removed. Please run the verify command, or allow the commands and I'll rerun.
- [ ] **A3** `feat` Triage from the item modal
  Allow triage from the item modal.
  - Question: The shell denied `npm test && npm run build && cargo test`, so nothing is verified. Can you run it (or allow it) and re-run this item? The Triage button is disabled while the modal has unsaved edits. Options: Run the verify command yourself and mark done if it passes / Allow npm and cargo commands and re-run this item.

## Needs input

## Parked
- Replace `map.html`: ideas, research and develop in one app. After usage and several projects work.
