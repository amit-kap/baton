# Baton interface review (D1)

Verdict: **Block.** There are 7 `HIGH` findings: keyboard access to card moves, toasts that time out, error recovery, a misleading error, two contrast failures and truncated text. Visual checks were done from the code, not in the running app (see Verification).

Run 2026-12-04 with `jakubkrehel/better-interface`, which pulls in all seven `better-*` domain skills. The review only reads code; nothing in `src/` was changed.

## Scope and coverage

**Scope:** the whole Baton window. That covers the project sidebar (sort, project list, usage panel), the header (project model, branch notice, run controls), the board (five columns, cards, card menu, drag and drop), the card dialog (new, edit, view, triage proposal), the Suggest models dialog, toasts, and the empty, loading and error states in `App.tsx`.

**Stack:** Tauri 2 + React 18 + TypeScript. The UI is built with Glaze (`@amit-kap/glaze` 0.5.0: shadcn on Base UI, Tailwind 4, Nova theme, `compact` density, light/dark set by the system). Icons are `lucide-react`. There is no i18n layer, so all copy lives inline in components.

**Convention docs found:** `AGENTS.md` (verify command only), `README.md` ("Glaze is the UI library… a missing component, bug or token goes to Glaze's backlog Inbox"), `concept.md`. There is no design-system doc; D6 will write `DESIGN.md`.

**Boundary:** the code is the evidence. The running app was not inspected: this run may not start dev servers and has no browser. Every rendered-only judgment is listed under **Not verified**.

| Domain | Evidence inspected | Result |
| --- | --- | --- |
| Accessibility | Every component in `src/components`, `App.tsx`, the Glaze button, sidebar, dropdown and toast sources, keyboard handlers, `MOVES` | 5 findings |
| Layout | Header, board columns, lanes, sidebar, dialogs, truncation sites | 2 findings |
| Writing | Every string in `src/` (buttons, menus, toasts, empty and error states) | 4 findings (1 excluded by cap) |
| Typography | `styles.css`, text sizes, tabular numbers, clamps, punctuation | 1 finding (1 excluded by cap) |
| Colors | Nova light and dark tokens; contrast computed for 9 pairs from the declared values | 3 findings |
| UI | Surfaces, dialog footers, icons, hover states | 0 findings (1 excluded by cap) |
| Motion | Transitions in components, Glaze's dropdown and toast motion, its reduced-motion tokens | 1 finding |

## Findings

| # | Severity | Domain | Location | Before | After | Why |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | HIGH | Accessibility | `src/components/Board.tsx:96`, `:425–455`, `:620–629` | Reordering inside Inbox or Open, and moving Open → Needs input, work only by dragging. The menu offers just "Move to top" and "Move to group". | Add `Move up` and `Move down` menu entries for Inbox and Open cards (they reuse `moveCard` with the neighbour as `before`), plus `Move to Needs input` for Open cards. Optionally add Alt+↑/↓ on a focused card. | Trigger: a path reachable by pointer but not by keyboard. Dragging needs a single-pointer alternative (WCAG 2.5.7, 2.1.1). |
| 2 | HIGH | Accessibility | `src/components/Board.tsx:354`, `src/lib/notify.ts:32` | The Undo toast after a delete closes after `timeout: 8000`; error toasts with Copy close after `timeout: 10000`. | Remove `timeout` from toasts that carry an action, so they stay until dismissed. | Toasts with an action or an error must not run on a timer (WCAG 2.2.1). An Undo that disappears before you reach it is a data-loss risk, especially since Delete/Backspace on a focused card deletes instantly. |
| 3 | HIGH | Writing | `src/lib/notify.ts:26` (used by about 15 call sites), `src/App.tsx:135`, `src/components/Board.tsx:365`, `src/components/UsagePanel.tsx:68` | `errorToast("Could not triage", e)` shows the raw error string with no next step. The board-level error is a red `<p>` with no retry. "Could not undo: the file changed" gives no way forward. A failed `runnerSetConfig` is not shown at all. | Give each call a next step: "Could not triage. Try again, or check that Claude is signed in." Give the full-board error a `Retry` button that calls `loadProjects`. Change the undo error to "Could not undo: backlog.md changed. Restore it from git if needed." Catch `runnerSetConfig` with an `errorToast`. | Trigger: an error that names no way to recover. Errors should say how to fix the problem, next to where it broke. |
| 4 | HIGH | Writing | `src/components/RunControls.tsx:35–36` | `const call = (f) => f().catch((e) => errorToast("Could not start", e));` This one helper is used for Start, Pause and Stop now. | Pass the action in: `call("Could not pause", () => runnerPause(dir))`, and the same for start and stop. | Misleads the user: a failed Pause or Stop reports "Could not start". |
| 5 | HIGH | Colors | `src/components/CardView.tsx:133` | `!model.explicit && "text-muted-foreground/60"`: a fainter model label marks "using the project default". | Remove the fade and add words: `{model.label}{!model.explicit && " · default"}`. | Two triggers. Contrast measures **2.29:1** in light and **3.29:1** in dark, against 4.5:1 for text (1.4.3). And the default-versus-set distinction is carried by color alone (1.4.1). |
| 6 | HIGH | Colors | `src/components/ProjectList.tsx:84–91`, `src/components/Board.tsx:543` | `text-muted-foreground` (oklch 0.556) on `bg-sidebar-accent` (0.97) on the selected project row; the same pair on `bg-muted` on a drop-target column. | Report to Glaze's Inbox as `(from Baton) Nova light muted-foreground fails 4.5:1 on muted/sidebar-accent; L ≤ 0.547 passes`. Until then, the selected row can use `data-active` text colors. | Trigger: text contrast **4.34:1**, under 4.5:1 (1.4.3), on the one row Amit is looking at. Dark mode passes (5.8:1). |
| 7 | HIGH | Layout | `src/App.tsx:125`, `src/components/RunControls.tsx:52`, `src/components/Board.tsx:591`, `src/components/SuggestDialog.tsx:46` | `truncate` with no way to see the full text: the branch warning, the runner status line, Open group names, and card titles in Suggest models. | Let these wrap instead of cutting them off. Give the header `flex-wrap h-auto min-h-12` so the branch warning gets its own line. Use `break-words` in place of `truncate` on group headings and Suggest rows. | Trigger: truncated content with no way to reach the full value. The branch warning ("won't run") is the line that matters most when it is cut. |
| 8 | MEDIUM | Accessibility | `src/components/CardMenu.tsx:79`, `src/components/UsagePanel.tsx:52` | `size="icon-xs"`, which is **20×20 px** at Glaze's compact density. | `size="icon-sm"` (24 px). | Below the 24×24 px minimum target (2.5.8). The card-actions button also sits inside another target, the card itself. |
| 9 | MEDIUM | Accessibility | `src/components/CardView.tsx:64–89` | A focusable `<div role="listitem" tabIndex={0}>` that opens on Enter or double-click and deletes on Delete/Backspace. | Make the card title a native `<button type="button" onClick={open}>`, so the open action has a role and a name. List the shortcuts with `aria-keyshortcuts="Enter Delete"`. | Screen readers announce a list item with no hint that it can be opened or deleted (4.1.2). |
| 10 | MEDIUM | Accessibility | `src/components/CardDialog.tsx:440–444`, `:507` | The triage proposal's ID or title error is a plain `<p>` under the body. The field gets no `aria-invalid` and keeps no focus. | Add `aria-invalid` and `aria-describedby` to the ID or Title input that failed, and move focus to it. Keep the message next to that field. | Validation errors must be tied to their field and announced (3.3.1, 4.1.3). |
| 11 | MEDIUM | Writing | `src/components/Board.tsx:573–574`, `src/App.tsx:137`, `:143` | "No items found" in every empty column, plus "click '+' to add an item". "No develop projects found." "This project has no backlog.md." | Write a line per column with one next step: Inbox: "Inbox is empty. Add an item with +." Open: "Nothing to run. Triage an Inbox item." Make the app-level states say what to do too: "Move a project to develop to see it here." | Empty states should say what the place is and how to fill it. "Found" reads like a failed search; "click" leaves out keyboard users. (D2 scope.) |
| 12 | MEDIUM | Typography | `src/styles.css:3–10` | `html, body, #root { user-select: none }`, with only `textarea` allowed. | Remove it from the root. Put `select-none` only on draggable cards and on `data-tauri-drag-region`. | Text Amit may need to copy can't be selected: IDs, Done and live card text in the view dialog, the board error. Never set `user-select: none` across the whole interface. |
| 13 | MEDIUM | Colors | `src/components/Board.tsx:115–121` | Column icons borrow semantic tokens: Needs input uses `text-destructive` (the red of Delete and errors), WIP uses `text-severity-medium`, Done uses `text-primary/70`. | Use `text-severity-medium` for Needs input (needs attention, not failure), and a neutral or `primary` tint for WIP. If Glaze has no attention or progress token, ask for one in its Inbox. | Use each color for one meaning. Red on "waiting for your answer" reads as an error. |
| 14 | MEDIUM | Layout | `src/components/Board.tsx:134`, `:558–568` | `opacity-0 … group-hover/header:opacity-100`: the Open column's "Suggest models" button is invisible until you hover over the header. | Show it always: pass `show` for `open` the same way as `inbox`. | A control hidden with no visible cue. Its only discovery path is hovering over a column header. |
| 15 | LOW | Motion | `src/components/CardMenu.tsx:85` (Glaze `dropdown-menu`: `data-open:zoom-in-95 fade-in-0`) | The card menu, also opened by right-click, plays a zoom-and-fade every time it opens. | `className="min-w-48 data-open:animate-none"` on `DropdownMenuContent`, so it opens instantly and keeps the close fade. | A menu opened many times a day should skip its opening animation. Glaze's reduced-motion tokens already handle the scale part. |

The cap excluded 3 findings: (1) the header Model/Effort selects have no visible "project default" label (Writing, `App.tsx:114`); (2) the dialog footers use icons inconsistently: the proposal's Cancel and Accept have icons, the edit dialog's Cancel and Save don't (UI, `CardDialog.tsx:387–391` vs `:519–526`); (3) `"..."` should be `"…"` in `firstWords` (Typography, `Board.tsx:105`).

## Where the findings go

Amit picks. This is a suggested routing:

| Finding | Suggested home |
| --- | --- |
| 1, 2, 4, 5, 8, 9, 10 | A new D item: "Accessibility fixes from D1" |
| 3, 11 | D2 (states) |
| 7, 12, 14 | D4 (stress test), or the new D item |
| 13, excluded (2) | D3 (hierarchy) |
| 15 | D5 (motion) |
| 6, plus the Glaze sides of 8 and 15 | A `(from Baton)` line in Glaze's Inbox |

### Amit's pick (2026-12-04)

Amit accepted the suggested routing as is. The new item is **D7**, placed right after D1.

| Findings | Goes to |
| --- | --- |
| 1, 2, 4, 5, 8, 9, 10 | D7: Accessibility fixes from D1 |
| 3, 11 | D2 (states) |
| 7, 12, 14 | D4 (stress test) |
| 13, excluded (2) | D3 (hierarchy) |
| 15 | D5 (motion) |
| 6, plus the Glaze sides of 8 and 15 | A `(from Baton)` line in Glaze's Inbox |

Still to do outside this run: add D7 to `backlog.md`, and add the `(from Baton)` line to Glaze's Inbox. This run is limited to the Baton folder and must not edit the backlog.

## Verification

**Done:**

1. Read every component in `src/components`, plus `App.tsx`, `main.tsx`, `styles.css` and `lib/notify.ts`.
2. Read the Glaze sources: `button.js`, `sidebar.js`, `dropdown-menu.js`, `styles/tokens.css`, `styles/base.css` and `styles/themes/nova.css`. These gave the control sizes (`icon-xs` is 20 px at compact), active-row colors, menu motion and the reduced-motion tokens.
3. Computed contrast from the declared Nova tokens with a short `node` script (achromatic OKLCH, so luminance = L³; alpha composited in sRGB). Results:
   - `muted-foreground` on: card 4.73, column `muted/40` 4.57, sidebar 4.53, `sidebar-accent` or `muted` **4.34**.
   - `muted-foreground/60` on card: **2.29** light, **3.29** dark.
   - Card focus border (ring) against white: 17.9.
4. Checked reduced motion: Glaze sets `--motion-scale: 0` and zeroes tw-animate translate and scale under `prefers-reduced-motion: reduce`, so dialogs and menus only fade. No finding.
5. Checked focus visibility: cards use `outline-none` with `focus-visible:border-ring`, a 1 px change from `border` to near-black (17.9:1). Buttons use Glaze's ring. No finding.

**Not verified (needs the running app):**

- How the header and board look at the 480 px board minimum, and at 200% zoom.
- How the toasts render, and whether Base UI's toast region is announced in WKWebView.
- A screen-reader pass with VoiceOver over cards, menus and dialogs.
- Whether text selection inside `<input>` still works under the root `user-select: none` in WKWebView.
- Dark-mode surfaces as rendered (the contrast numbers are computed, not measured on screen).

## Verdict

**Block:** findings 1–7 are `HIGH`. Fix them before calling the interface done. Every domain was inspected from the code; no domain is `Not reviewed`. The rendered-only checks listed above stay open.
