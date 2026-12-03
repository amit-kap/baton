# Backlog

What is left to do on Duet after v1 (tag `phase-10`). `prd.md` says how Duet behaves; this file says what to change next.

It has two kinds of work:

- **Open items**: small, clear changes. Each one is one branch and a few commits. Work through them top to bottom within a group, or take the one Amit names.
- **Milestones**: big goals (L1 to L5, from PRD 13). Each one is planned into steps in this file when Amit starts it, and tagged `phase-LN` when done.

## Rules

1. An item that changes behaviour the spec describes updates `prd.md` in the same change. A choice the spec does not settle goes in `decisions.md`.
2. Done means run and tested as in `AGENTS.md` Verification. Then remove the item from this file and add a one-line entry to `changelog.md` (format at its top).
3. New findings go in **Inbox**, raw: one line each, no ID or type needed. At the start of a session the agent tidies them (ID, type, clear wording, duplicates merged) and proposes a group for each; Amit approves. Nothing in Inbox is worked on until then.

**Types:** `bug` broken · `ux` how it feels or looks · `feat` new · `ax` agent experience through MCP · `chore` code health, no behaviour change.

## Open items

Groups used so far: Look and spacing, Canvas, Settings and files, Text, Test reliability, Agent experience (MCP), Code health.

### Look and spacing

- [ ] **U22** `bug` The gradient editor's stop handles reach about 5px past the properties panel's 12px edge on both sides (Glaze's drawing). (U14, 2026-12-02)
- [ ] **U23** `ux` Confirm or undo: whether Pages is collapsed is now kept while the file is open (it used to reset on a switch to Theme and back). (U13, 2026-12-01)
- [ ] **U24** `chore` Waits for Glaze: `ToggleGroupItem` has no square icon size (default 36 by 28), so the rail narrows it with `px-2`. Logged as GLAZE_CATCHUP 2.21; when Glaze has the size, use it and drop the override. (U12, 2026-12-01)
- [ ] **U25** `bug` The fill picker jumps when the kind of fill is switched near the bottom of the window: the colour picker's popover is 330px tall and the gradient editor's 136px, so where the tall one had to move up to fit, choosing Gradient drops the popover 194px and the Solid / Gradient / Image switch leaves the pointer. Tried on 2026-12-02 (DECISIONS 309): holding the popover's top needs Base UI's `sticky`, which Glaze's `PopoverContent` does not pass on (GLAZE_CATCHUP 2.22). Waits for that Glaze change, or for Amit to pick one of the two other ways in 309. (U16, 2026-12-02)

### Canvas

- [ ] **C25** `bug` The drag lift still leaves a dragged node under later siblings when its stacking-context frame has no position and holds other absolute boxes placed against a farther ancestor (several absolute children, or an Option copy whose original stays inside). Pinning those boxes for the drag would close it; an Option copy's original place must come from the document, not the DOM. Only frames in the flow of a block frame are affected. (C23, 2026-12-02)
- [ ] **C27** `bug` Flex on an imported image does not work. Needs a repro from Amit first: an `img` holds no children, so is it flex on the image or on the frame around it? (Amit, 2026-12-02)
- [ ] **C28** `feat` A line primitive: a tool that draws a straight line. May instead wait for L4 (pen and vector editing). (Amit, 2026-12-02)
- [ ] **C29** `feat` Select several nodes inside a frame by dragging a marquee. Today a marquee starts only on empty canvas, and a drag inside a frame moves the frame. (Amit, 2026-12-02)

### Settings and files

- [ ] **S15** `feat` Home: sort files by last updated or A to Z. (Amit, 2026-12-02)
- [ ] **S18** `feat` Choose a frame as the file's thumbnail on Home, instead of the render of the canvas. (Amit, 2026-12-02)

### Text


### Test reliability

- [ ] **Q8** `bug` `tests/mcp/agent-presence.spec.ts` "C11: over 30 frames…" fails about 1 run in 25: one store update lands about 200 ms into the frames it watches. Find the update (something settling after `startWork`) and wait for it before measuring. (Q6, 2026-12-01)

### Agent experience (MCP)


### Code health



## Inbox

Raw notes. Add anything here, any wording.

- `drop-plan.ts`: the `reflows` flag (and `reflowsInFlow`, and the caller in `use-canvas-input.ts` that passes it) is not read any more since C24 made every flex and block frame take any node. Remove it and fold the C17 unit cases into the C24 ones. (C24, 2026-12-02)
- e2e drags are paced by the frame (Playwright sends one pointer move a frame), so the pointer speed a test produces doubles on a 120 Hz display. `move.spec.ts` was fixed for it (Q13, DECISIONS 299); other drag helpers take the same fixed number of steps and may sit close to the fast-pointer limit. Give the suite one shared, paced drag helper, or hold the test window at 60 frames a second. (Q13, 2026-12-02)
- add an option to ungroup a frame - break it back to its elements - right click context menu
- add a clipboard preview widget - when clipboard has content image or text open a preview card at bottom right with the elements in it - allow to drag and drop to the canvas
- show the version and build number in the app (for example "Duet 1.0 (build 148)" in Settings and `duet --version`); the build number is the count of commits on `main`, computed at build time and never stored in a file (Projects develop flow, 2026-12-03)

## Parked

Notes that wait for a later item, not worked on alone.

- The Layout section's `+` adds only flex; when Grid comes, the "Flex" caption becomes a type picker. Belongs to the Grid item. (C20, 2026-12-01)
- Line height Auto and the size scaling are for whole text nodes; spans have no panel yet. Belongs to L5 rich text. (T4, 2026-12-01)

## Milestones

From PRD 13, in this order. Each is planned here when started.

- [ ] **L1 Tokens and Theme tab.** Design tokens (color, radius, spacing, font, number), bound to any style field, edited in the Theme tab, read and written by agents through MCP. Agents also read Duet's own theme this way; until then, mocks of Duet's UI use hard-coded values.
- [ ] **L2 Components.** Main components and linked instances with overrides.
- [ ] **L3 Code export and repo sync.** Whole frames as React files, tokens synced with a project repo.
- [ ] **L4 Pen and vector editing.** A pen tool, point editing, boolean operations.
- [ ] **L5 Extras.** Guides, selection colors, video fills, rich text, PDF export, comments.
