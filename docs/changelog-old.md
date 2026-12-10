# Baton: changelog

Finished work, newest first, one line each: the title and the commit. Baton and agents add a line when an item is done; nobody reads this file whole.

Earlier entries were filled in from git history on 2026-12-03.

## Unreleased
- **R8** `chore` Test items at once with real sessions: two in flight then Stop now (both end in about 1 s, nothing lands, no attempt counted), a usage hold (both finish, nothing new starts) and two Blocked items (one waits, the other goes back to Open, both land once the folder is clean) all behave as designed; `real_sessions_items_at_once`, run by hand. d21ac77
- **R9** `bug` Wait for a backlog change when idle: with a free place and nothing to pick, the project loop sleeps until an item ends, backlog.md changes or items at once is raised, instead of asking git every 2 seconds. d11b03d
- **D18** `chore` Swap Glaze stand-ins for 0.6.0: status hues, quiet fields, status Badge pills, the toast offset and `useGroupRef` come from Glaze; light Done and Needs input keep darker values for contrast. 0dbccf0
- **V1** `feat` Show version and build in the app: Settings shows "Baton 0.1 (build N)", with N counted from main at build time. 4de6a23

## 2026-12-06
- `feat` The built app carries the build number (the commit count) as `CFBundleVersion`, so About shows "0.1.0 (N)"; `scripts/build.sh`, which Baton's rebuild also uses.
- **V2** `feat` Raise the version when a milestone ends. 9f449f9
- **R7** `chore` Stop reading kind and phase. 46cce85
- **R6** `feat` Never write the build number into concept.md. 11c926d
- **R5** `feat` Changelog lines go under Unreleased. 0c800fb
- **L2** `feat` Stats view, per project and for all projects: Needs input per 10 items first, with its weekly trend, causes and every question, a model table and time by phase; model suggestions from the results feed the model rule. ccb48dc
- **L3** `feat` Rate Done items 1 to 5 on the card, in the item dialog, or once when the status bar asks; every changelog line now shows in Done. 7973aec
- **L1** `feat` Run log and Needs input log: one line per run and per question, with its cause and how it was resolved; Rebuild history fills them in from past runs. cd41a83
- **D2** `ux` Dropped, not built: the screen states were already covered by an earlier UI change (Needs input answer: not relevant).
- `bug` After a usage limit or Stop, the retry tells the agent the branch already holds its earlier work. 412d69b

## 2026-12-05
- `ux` Sidebar rows show the state as one icon beside the name; the row menu is on the name's line. 37e1638
- `ux` A branch other than `main` is neutral, not amber; its tooltip says the board shows that branch while Baton runs from `main`. 5baa265
- `ux` Buttons in bars use Glaze's default size (28 px), so the hover fill is not tight around the icon. f0a5cbf
- **D17** `ux` Traffic lights level with the sidebar toolbar; runner messages only in the status bar; a row never repeats its group heading; top-bar dropdowns name their choice. 9d81621
- `ux` After Baton rebuilds itself the top bar says "Baton was rebuilt and reopened", not "Updated"; sidebar rows show states only. 3209789
- **D16** `ux` Settings in sections, with a sentence on every setting. 55b6427
- **D15** `ux` Status bar: neutral usage bars with a hold tick; the theme is one icon menu; only state words carry colour. 55b6427
- **D14** `ux` Item dialog: one column, title and text edited in place, one row of properties. 55b6427
- **D13** `ux` Top bar: information left, run settings and Start / Pause right; New item and Suggest models moved to their column headers; counters row removed. 55b6427
- **D12** `ux` Sidebar: quiet search, sort and add icons; every row has the same two lines; the menu covers no value; Reveal in Finder. 55b6427
- **R4** `feat` A project can work 1 to 3 items at once. 2202928
- `bug` A blocked item that main moved past runs again cleanly. 2202928
- **D11** `ux` Item dialog: status header, a rail of fields, actions in the footer. 6e8d670
- **D10** `ux` Board: counters with their actions, tinted resizable columns, borderless cards with run order, a clear working-now indication. 6e8d670
- **D9** `ux` Top bar with version, branch and every action; status bar with usage rings, running and needs-you counts, theme and Settings. 6e8d670
- **D8** `ux` Sidebar: search, sort and filter, add and remove a project; rows show open count, branch, last change and runner status. 6e8d670
- **D6** `ax` Design rules written down in `DESIGN.md`; `AGENTS.md` points to it. 6e8d670

## 2026-12-04
- `feat` The concept's version shows the current build number after every Baton commit. 506968f
- `bug` Restarted items pick up fixes that landed on main while they waited. 00ae7f2
- `ux` Model settings changed outside Baton show up when its window gets focus. 6f0984d
- `feat` Fable is a model option for projects and items. 78d7bcd

## 2026-12-03

- **D5** `ux` Motion and feel pass. 44b9f3a
- **D4** `ux` Stress test with worst-case data. b3386bc
- **D3** `ux` Spacing, type and hierarchy cleanup. 01764cd
- **D1** `ux` Ranked review of the whole interface. a5f4d94
- **M1** `feat` Per-project default model and effort. e0c0d2d
- **X1** `ux` Remove Open label and add empty-column placeholders. d5cc9f1
- **A4** The Inbox column's + button is now always visible instead of appearing only on hover. b017cb3
- **A3** Triage button in the item modal now works with unsaved edits: it saves them, then triages. ab1ea24
- **A2** Inbox + button now opens a new-item modal instead of an inline textarea. 9b0f228
- **A1** Sort the projects sidebar A-Z, by last updated, open items, or status. 9b67ba6
- The agent may run every program in the project's Verify command (cargo was denied, so Baton's own items all stopped). ccf3610
- Board edits reach the runner: on main, Start and each landing first commit backlog.md alone; the board says when the folder is on another branch. 9047081
- A1-A3: sort sidebar, new inbox item modal, triage from the item modal. d07b7c2
- Done cards are grey whatever the changelog format. 4a5afaa
- A backlog item added by hand gets its created time when Baton first sees it. 6a2ee11
- Cards show when they were created: from git history, or recorded by Baton when added or triaged. 2950ce7
- Card editor modal (edit, read-only, triage proposal); model and effort per card, Suggest models, runner passes them. da4066e
- Triage runs on Haiku. c637473
- Changelog line: title plus the work commit's hash (bookkeeping is its own commit); no placeholder words; escape code-fence marks in bodies. 582e333
- **B3** Cards show a title; opening one edits title and body separately; triage writes both; changelog uses the title. 20bbb18
- Alert toasts get a Copy button. 391eb62
- AGENTS.md: Verify line for Baton. 67a263b
- Backlog B3: card title and body. de43dfa
- README: steps, not versions. e0b33d1
- Drop v0.x labels: a tool has no version, only steps and the build number. 97261a2
- Card menu: right-click opens the button's menu (Base UI ContextMenu swallowed presses in WebKit); stack triage fields. 6afecb2
- Board: triage on drop, card menu, delete with Undo, drop rules; changelog titles on Done. 7a7771f
- Resizable sidebar; refresh usage on demand. 102ec27
- UI: Linear-style board (status icons, soft columns, flat cards, quieter sidebar). e447020
- backlog: tidy empty Open items. 33f3c89
- **R1** spike with the real agent; usage from unifiedWindows and /usage. 3105b50
- R3 + U1: Start/Pause loop, Needs input answers, state and recovery, usage and hold. bf0a37b
- **R2** runner core, one item end to end. 3fee17f
- **B2** project list sidebar with concept header fields. deae1d9
- concept: version build 7. f6062dd
- B1 done: Run section, B1 removed, concept next/open. 3b8f7d7
- **B1** the board UI. cf3a0d1
- **B1** Tauri scaffold, backlog parser and native file commands. d45de06
- concept: repo link. f53dda8
- concept: next. d530235
- Baton: concept, README, backlog and runner design. d92e3f4
