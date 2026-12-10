---
version: alpha
name: Baton
description: A personal Mac app that shows a project's backlog as a board and lets an agent work through it. Neutral Glaze Nova UI, compact density, hue reserved for board state.
colors:
  background: "oklch(1 0 0)"
  foreground: "oklch(0.145 0 0)"
  card: "oklch(1 0 0)"
  muted: "oklch(0.97 0 0)"
  muted-foreground: "oklch(0.556 0 0)"
  border: "oklch(0.922 0 0)"
  ring: "oklch(0.708 0 0)"
  sidebar: "oklch(0.985 0 0)"
  destructive: "oklch(0.577 0.245 27.325)"
  status-inbox: "oklch(0.5 0.03 262)"
  status-open: "oklch(0.5 0.17 256)"
  status-wip: "oklch(0.5 0.21 296)"
  status-done: "oklch(0.48 0.12 156)"
  status-needs: "oklch(0.5 0.12 62)"
  status-error: "oklch(0.577 0.245 27.325)"
typography:
  sans:
    fontFamily: Geist Variable
  mono:
    fontFamily: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas
  caption:
    fontFamily: Geist Variable
    fontSize: 0.75rem
    lineHeight: 1.33
  body:
    fontFamily: Geist Variable
    fontSize: 0.875rem
    lineHeight: 1.43
  title:
    fontFamily: Geist Variable
    fontSize: 1rem
    lineHeight: 1.5
    fontWeight: 600
rounded:
  base: 0.625rem
spacing:
  base: 0.25rem
---

## Overview

Baton is a dense, quiet work surface. The board must show hierarchy and order at a glance, with no taglines or helper text.

The base UI is neutral Glaze Nova at compact density. Colour, motion and emphasis are spent only on what the board is doing.

Status hues are Glaze's (0.6.0); `src/styles.css` maps the board states onto them and holds Baton's few overrides. Never edit Glaze from this repo. If a token or component is missing, build it locally and request it in Glaze's backlog Inbox as a `(from Baton)` line.

## Colors

Neutral everywhere except board state. Hue means state, and each state has exactly one hue:

- Inbox: slate (Glaze `status-neutral`)
- Open: blue (`status-info`)
- In progress: violet (`status-progress`)
- Done: green (`status-done`)
- Needs you: amber (`status-attention`)
- Error: the destructive red (`status-error`)

Baton keeps its own board names in `data-status` (`inbox`, `open`, `wip`, `done`, `needs`, `parked`, `error`); `src/styles.css` maps each onto its Glaze state. In light mode Glaze's done and attention hues fall under 4.5:1 on their pill, so Baton overrides those two with the darker values in the frontmatter (requested in Glaze's Inbox).

Apply a hue by setting `data-status` on a container, then use `text-status`, `bg-status/15` or the `status-surface` utility inside it. Never hard-code a hue in a component.

Hue belongs to state, never to data. A number, a bar or a date stays neutral; only the word that names a state carries its hue. Usage is the example: the bar and the percentage are neutral, and the word "holding" beside them is amber.

Amber means waiting: for you (needs you) or for a limit (holding). A branch other than `main` is information, not a state: it stays neutral, and its tooltip says the board shows that branch while Baton runs from `main`. Red is only for errors, blocked projects and destructive actions. Violet is only for work happening now.

Tints are mixed in oklab. Mixing in oklch shifts the hues toward pink.

Each status hue passes 4.5:1 as text on the page, a card, a tinted surface and its own 15% pill, in both modes (measured 2026-12-05). The one exception is error red on a pill in light mode, so error is never put on a pill.

Text set straight on a tinted column (group headings, the empty line) uses `text-foreground/70`: `muted-foreground` there falls just under 4.5:1 in light mode. On cards and the page, `muted-foreground` is fine.

## Run report

When a run ends, the status bar's "Run ended: …" message is a ghost button that opens a Glaze Dialog with the run's plain-text report in a monospace block (no helper text), and the report stays in the project's state until the next run starts.

## Themes

Light and dark follow the system. The status bar has one icon button that shows the current mode and opens a menu of the three; Settings has the same choice as a labelled control. The frontmatter holds light values; dark values:

| Token | Dark value |
| --- | --- |
| background | oklch(0.145 0 0) |
| foreground | oklch(0.985 0 0) |
| card | oklch(0.205 0 0) |
| muted | oklch(0.269 0 0) |
| muted-foreground | oklch(0.708 0 0) |
| border | oklch(1 0 0 / 10%) |
| ring | oklch(0.556 0 0) |
| sidebar | oklch(0.205 0 0) |
| destructive | oklch(0.704 0.191 22.216) |
| status-inbox | oklch(0.76 0.03 262) |
| status-open | oklch(0.76 0.12 256) |
| status-wip | oklch(0.78 0.13 296) |
| status-done | oklch(0.8 0.15 156) |
| status-needs | oklch(0.83 0.14 82) |
| status-error | oklch(0.704 0.191 22.216) |

The surface wash (`--status-tint`) is 5% in light and 4% in dark.

## Typography

Geist Variable for all text, tabular numerals for every count, age and time. The monospace face is for item IDs, versions and branch names only.

The scale is Glaze's: caption for metadata, labels and card footers; body for card text and controls; title for the project name and dialog text. Weight 500 marks labels and counts; 600 is for the project name and the title of an item in its dialog.

## Layout

All spacing is a multiple of the base step. The one exception is half a step between rows of a dense list, such as sidebar project rows.

The window is a sidebar on the left, then a top bar over the board, with a full-width status bar along the bottom.

The top bar reads left to right as information, then controls. Left: the project name, its version, its branch and the `Board | Stats` switch. Right: the project's run settings (model, effort, items at once) and Start, Pause and Stop now. Nothing else goes there. Each run setting is a dropdown whose menu names the choice above its options.

The top bar and the sidebar's toolbar are one 48 px row; the window's traffic lights are centred on it (`trafficLightPosition` in `tauri.conf.json`).

An action that belongs to one column lives at the end of that column's header: New item on Inbox, Suggest models on Open. A view action shows only while it applies: Equal widths appears in the top bar after a column was resized.

The status bar holds usage on the left, and on the right the open project's message, the theme, settings and build. Every message from the runner goes there and nowhere else: what it is doing, why it is blocked, how the last run ended.

Say a thing once. A sidebar row sits under a group heading (Running, Needs you, Idle), so it shows only an icon for its state and never repeats the heading in words. A count shown in one place is not repeated in another.

A sidebar row has the same two lines in every state: the name with its state as one icon right beside it (the words are in the icon's tooltip), then branch, open count and last change. The row's menu button appears on hover at the end of the name's line, in space that line keeps free, so it never covers a value. A number never stands without its unit or label.

Board columns run Inbox, Open, In progress, Done, Needs you, Parked. Only Inbox, Open and Parked are sections of `backlog.md`; In progress holds the Open items the runner is working on, and Needs you the Open items whose last `Question:` has no `Answer:`. Done comes from `changelog.md`. Milestones (`### M<n> <name>`) show as the lanes inside Open, the items with no milestone first. They share the width equally, can be resized, and keep a minimum width; a narrow window scrolls the board sideways. Groups inside a column sit further apart than cards inside a group. Each board action is one `Backlog:` commit, pushed at once: a card's menu offers only what the process allows in its column (Open, Open in a milestone, Park, Drop, Answer), and a drag is allowed only into Open (open) or Parked (park). Drop asks for the reason in a small dialog. The New item dialog has type, title, details and Done when, and adds only when all are filled.

Narrow windows collapse labels to icons with container queries (`@max-*`). Nothing wraps or clips; truncated text carries its full value in a tooltip.

Icons come only from `lucide-react`. Never use text glyphs or hand-drawn SVG as icons. The custom mark `LiveGlyph` is a data display, not an icon.

## Elevation & Depth

Depth comes from tone, not shadow. The page is `background`; a column is a surface washed with its state hue; a card is the neutral `card` surface on it.

Cards are borderless and carry a faint shadow that grows slightly on hover. Read-only cards (Done) drop the shadow and fade.

The column carries the state colour; the card stays neutral. A card's hue appears only in its run-order badge, its live ring and its question notes.

## Shapes

One radius input, `rounded.base`, drives everything. Columns use the larger step, cards the medium step, small chips and badges the smallest. Count pills and the step bar are fully round.

## Components

Always use Glaze components for controls, dialogs, menus, tooltips, toasts, selects and segmented controls. Buttons are used as they are: no class changes a button's size, fill or hover, only its text colour or its place in a layout.

The quiet selects and the ID field in the item dialog use Glaze's `quiet` variant (no border until hovered). Status pills (column counts, the dialog's status) are Glaze's `status` Badge. One place still restyles a Glaze component by class because Glaze has no variant for it yet: the usage bar (neutral fill, a tick at the hold level), requested as N6. Add no new restyle without filing a request in Glaze's Inbox.

Buttons in a bar (top bar, sidebar toolbar, column header, status bar, dialog header) use Glaze's default size, 28 px at compact density, so the hover fill has room around the icon. The small sizes (`sm`, `icon-sm`, `icon-xs`) are only for buttons inside dense content: a card, a list row, a field. Prefer `ghost` for quiet toolbar icons and `outline` for secondary actions; the filled primary button is for the one main action in a view, such as Start.

A card shows only: run order (Open column only), type icon, ID, title, model and effort, and age since last update. The item dialog carries everything else; do not add facts to the card.

A Done card adds one thing: its rating, at the start of the footer row. It is neutral. Unrated, nothing shows until the card is hovered or focused, when the scale 1 to 5 (1 bad, 5 good) appears. Once rated, only the value shows (`4/5`, tabular); hover or focus swaps it for the scale so it can be changed, and nothing moves. A low value is not red. Keys 1 to 5 rate the focused card and 0 clears it. The Done item dialog has the same scale, an optional note and one optional tag.

After a run lands, the status bar asks once, on its right side, `Rate D7?` with the five values and Skip. If the item says it fixes an earlier one, it then asks `D9 fixes D7. Lower D7?` with 1, 2 and Keep. Both are neutral and never asked again.

The item dialog is one column. The header has the status pill, the ID, the run order, the dates and Close. Then the title at heading size and the text, both edited in place with no box around them. Then one row of properties (type, model, effort), each a quiet select beside its name. Actions sit in the footer; a read-only item has no footer. The only boxed field is the answer to a question.

Stats is a second view of a project, switched from the top bar, and a third for all projects, opened from the chart button in the sidebar toolbar (no project is selected while it shows). It is one scrolling column, 960 px at most, in sections like Settings, under one range control (7 days, 30 days, 90 days, All). A Model suggestions section sits above everything else, only when there are proposals: one plain line per proposal (Duet `bug` on Haiku: 4 of 9 failed, use Sonnet), with a small outline Reject and a small Accept button, neutral like the rest. The headline row comes next and its first, largest tile is Questions per 10 items, the main metric; then its weekly trend, the Questions panel, the model table and time by phase. All data is neutral: lines, bars and numbers use foreground and muted tokens, with 4 px rounded bar ends. The only hue is the word "waiting", in amber. Missing values are an en dash; a section with no data says "No runs yet" in one quiet line.

Usage is a thin neutral bar with a tick at the hold level, the percentage, and the reset time.

Settings has sections in a list on the left; each setting is a row with its name, a sentence on what it does, and its control. A new setting goes into a section; a new area gets its own section.

A card being worked on is the live card: the live ring, the shimmer text for the current step, and a five-segment stepper whose running segment is striped. Sidebar rows, the top bar and the status bar show the same live treatment for "work is happening now".

## Motion

Motion only says that something is happening. The only looping motion is "work is happening now": the live ring, the shimmer text, the striped step and the dot-matrix glyph. Everything else is a short state transition using Glaze's duration tokens.

Keyboard-triggered UI does not animate: dialogs and menus opened by key appear at once, and focus moving across cards snaps. Pointer use keeps Glaze's motion.

Reduced motion is honoured. Every looping effect has a static fallback that keeps the hue.

## Do's and Don'ts

- Do keep text and surfaces neutral unless they show board state.
- Do set `data-status` once on a container instead of colouring each child.
- Don't hard-code a hue, or use text glyphs or hand-drawn SVG as icons.
- Don't add taglines or helper text. Two exceptions: Settings explains every setting in a sentence, and an icon-only button has a tooltip that says what it does.
- Don't show a bare number, or let a hover control cover a value.
- Don't colour data; colour the word that names the state.
- Don't use spacing that is not a multiple of the base step, except half a step between rows of a dense list.
- Don't add looping motion for anything but live work.
- Don't edit Glaze from this repo.
