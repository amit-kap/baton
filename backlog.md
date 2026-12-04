# Baton: backlog
What is left to do. This is a tool (develop.md section 9): a finished item leaves the backlog and gets one line in `changelog.md`.

Key: **B** board, **R** runner (from `docs/runner-design.md` section 8), **U** usage and several projects, **D** design pass (UX and UI).

## Inbox

## Open items

### Design pass
Work in this order: D1 decides what the rest fixes, and D5 polishes only what is final. Skills are in `~/Personal/SharedContext/Skills/`.

- [ ] **D1** `ux` Ranked review of the whole interface
  Run `jakubkrehel/better-interface` on the running app: accessibility, layout, writing, type, color, polish, motion.
  Read-only. Output: one ranked report in `docs/ux-review.md`.
  Findings Amit picks become new D items; D2–D5 absorb the ones in their scope.
  Done when the report exists and Amit has picked what to fix.
  - Question: The review is in docs/ux-review.md. Which findings should be fixed? Should they follow the suggested routing in the report: 1, 2, 4, 5, 8, 9 and 10 as a new accessibility D item, 3 and 11 into D2, 7, 12 and 14 into D4, 13 into D3, 15 into D5, and 6 to Glaze's Inbox? Options: Accept the suggested routing as is / Fix only the 7 HIGH findings now, as one new D item / I'll pick finding by finding.
  - Answer: Accept the suggested routing as is. Make the new accessibility item D7, placed right after D1.
- [ ] **D2** `ux` Design every state of each screen
  Run `raphaelsalaja/states`: no projects, empty board, loading, runner failed, blocked and paused projects, a backlog that fails to parse, a file changed outside Baton, a long list.
  Done when each state has a designed view and was seen in the app.
- [ ] **D3** `ux` Spacing, type and hierarchy cleanup
  Run `ui-skills/baseline-ui`. Every spacing value on the 4px grid; clear hierarchy between project, group and card.
  Done when no off-grid values remain and tests and build pass.
- [ ] **D4** `ux` Stress test with worst-case data
  Run `emilkowalski/break-ui` on cards, lists and selects: long titles, 200 items, Hebrew and mixed RTL text, emoji, missing fields, zero items.
  Done when nothing overflows, clips or breaks.
- [ ] **D5** `ux` Motion and feel pass
  Run `emilkowalski/emil-design-eng` last, once layout and states are final. Report as its Before / After / Why table.
  No motion on keyboard or high-frequency actions; respect reduced motion; buttons respond on press.
  The agent applies its own table without waiting for Amit; he reviews the result in the app afterwards.
  Done when every row in the table is in, or skipped with a reason, and checked in the app.
- [ ] **D6** `ax` Write the design rules down
  Run `ui-skills/create-design-md` to write `DESIGN.md` from the finished UI, and point `AGENTS.md` at it, so later agents keep the same look.
  Done when `DESIGN.md` exists and `AGENTS.md` links it.

## Needs input

## Parked
- Replace `map.html`: ideas, research and develop in one app. After usage and several projects work.
