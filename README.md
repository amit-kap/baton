# Baton

A personal Mac app: each develop project's backlog is a board (Inbox | Open | WIP | Done | Needs input), and pressing Start lets Claude Code work through the Open cards on its own: one card per branch, verified, merged and pushed.

Vision (Amit, 2026-12-03): a simple UI to automate and speed up the development process.

## Status

A tool in the Projects develop flow (`~/Personal/Projects/_process/develop.md`, section 9). Work is in `backlog.md`; the design of the agent runner is in `docs/runner-design.md`. All three steps (board, runner, usage and several projects) are done. Next: add a `Verify:` line to a project and press Start.

## Stack

Tauri 2 + React + TypeScript, UI built with Glaze (`@amit-kap/glaze` from npm), like Monocle. macOS on Apple Silicon.

## Rules for any agent working here

1. Read `concept.md`, this file and `backlog.md` first; for runner work also `docs/runner-design.md`.
2. Glaze is the UI library. A missing component, bug or token goes to Glaze's backlog Inbox as one line starting `(from Baton)`, committed and pushed to Glaze's `main` at once (`_process/develop.md` section 11). Never edit Glaze from here.
3. Baton edits other projects' `backlog.md` files: keep their exact format (sections and `- [ ] **ID** \`type\` text` lines), never reorder or drop what it does not understand, and write atomically.
4. When an item is done, remove it from `backlog.md` and update `next`, `open` and `updated` in `concept.md`.

## Run

Needs Node 24 and Rust (stable). Install once with `npm install`.

1. **Dev:** `npx tauri dev` opens the app with hot reload.
   - **UI only:** `npm run dev`, then open `http://localhost:1430` in a browser. With no Tauri backend it answers from `src/dev/mock.ts`: sample projects in every state and a pretend runner. `?scene=empty` and `?scene=error` show those states. The mock is not in the built app.
2. **Tests:** `npm test` (backlog parser, on copies in `fixtures/`) and `cargo test` in `src-tauri/` (project list, atomic write).
3. **Build:** `bash scripts/build.sh` (`npx tauri build --bundles app` with the build number, the commit count, set as the app's `CFBundleVersion`). The app lands in `src-tauri/target/release/bundle/macos/Baton.app`; drag it to Applications.
4. **Runner data:** `~/Library/Application Support/Baton` (config, usage, state per project, run logs). Set `BATON_HOME` to use another.
5. **Projects folder:** `~/Personal/Projects` by default. Set `BATON_PROJECTS_ROOT` to use another, for example the fixtures:

```bash
cp -R fixtures/projects /tmp/baton-projects && BATON_PROJECTS_ROOT=/tmp/baton-projects npx tauri dev
```

Test on a copy like this; never point a test at a real project's `backlog.md`.

**Using the app**

1. **Sidebar:** projects in three groups: Running, Needs you, Idle. Each row has two lines: the name with an icon for its state (hover it for the words: which items run, how many questions wait, why it is blocked), then the checked-out branch, the open count and when `backlog.md` last changed. The three icons at the top search (by name, folder or branch), sort and filter (A–Z, last updated, open items; hide groups) and add any folder that holds a `backlog.md`. A row's menu (`…` on hover, or right-click) starts or pauses it, reveals it in Finder, or removes it from Baton: its files are never touched, and Settings restores it.
2. **Top bar:** on the left the project, its version and its branch. On the right the project's run settings (default model, default effort, and 1 to 3 items at once; each menu names what it sets), then Start / Pause / Stop now.
3. **Board:** `+` on the Inbox column (or `N`) adds an item. The sparkles button on the Open column asks Claude to propose a model and effort for the items that have none of their own. Drag cards between columns and groups; drag a column's edge to resize it. To get equal widths back, double-click an edge or use Equal widths, which shows in the top bar while the widths differ. Double-click a card, or press Enter on it, to open it. Each card has a menu (`…` on hover, or right-click); Delete on a focused card removes it, with Undo in the toast. Dropping a raw Inbox line into Open asks Claude for a type, group and wording (Baton picks the next free ID); nothing is written until you Accept. Only the runner puts cards in WIP and Done. Done shows every `changelog.md` line and is read-only, apart from its rating.
4. **Cards:** an Open card shows its run order (1 runs next), type, ID, title, model and effort, and how long ago it changed. The item dialog shows the rest: click the title or the text to edit it in place, and change type, group, model and effort in the row under the text. A card being worked on shows its step, a five-part progress line and what the agent is doing. Rate a Done card 1 to 5 (1 bad): hover it, or focus it and press 1 to 5 (0 clears); the item dialog adds a note and a tag. After a run lands, the status bar asks once, `Rate D7?` or Skip, and if the item fixes an earlier one, whether to lower that one. Ratings are stored per project in Baton's data folder (`ratings/`).
5. **Status bar:** the 5-hour and weekly usage bars (the tick is where Baton holds; "holding" shows when it does), a refresh that asks Claude Code's `/usage` now (no model call), the open project's message (what the runner is doing, why it is blocked, how the last run ended), the theme and Settings.
6. **Settings:** four sections, each setting with a line on what it does. General (theme, version), Runner (projects at once, and Rebuild history, which fills the run and Needs input logs in from past runs), Usage limits (the two hold levels), Projects (the projects folder, hidden projects).
7. **Stats:** `Board | Stats` in the top bar switches a project to its numbers; the chart button in the sidebar toolbar shows all projects together. A range (7 days, 30 days, 90 days, All) sets the period. First the headline row: Needs input per 10 items (the main metric: how often the agent had to ask), items done, first-try success, median time per item and cost per item. Then Needs input per 10 items by week, why and how long items waited with every question and how it was resolved (the folder button opens that run's logs), a table by model and effort (runs, first try, Needs input rate, average rating, share rated 1–2, cost) and time by phase. The numbers come from the run log, the Needs input log and the ratings. When a project's runs of one item type on one model fail more than 30% of the time (or an Opus group never fails and is rated 4 or more), a Model suggestions section at the top proposes one model up (or down) with Accept and Reject; accepted ones are added to the model rule that triage and Suggest models use for that project, and Fable is never suggested.

Edits to `backlog.md` from elsewhere show up at once; a save that finds the file changed underneath is refused and the board reloads.

## Running a project

Start in the top bar makes Baton work through the project's Open cards, top first. It works one at a time by default; the top bar sets 1 to 3 items at once for that project. The design is in `docs/runner-design.md`.

1. **Before the first Start:**
   - `claude auth login` once in Terminal: Baton runs Claude Code on your plan, never an API key.
   - The project's `AGENTS.md` on `main` needs one line `Verify: \`<command>\`` (for example `Verify: \`pnpm verify\``). Without it, Start refuses: that command is what decides whether work lands.
2. **Each card:** its own worktree in `Projects/.baton/worktrees/<project>/<id>` on branch `baton/<id>`, install, the agent, then Baton itself commits, squashes, rebases on `main`, then adds a second commit that updates `backlog.md`, `changelog.md` (the item's title and the work commit's hash) and the concept header, runs Verify, merges into `main` and pushes. Your folder is only ever fast-forwarded, and never if that would touch your uncommitted files (the project shows Blocked; Resume retries).
3. **Needs input:** a question, a red Verify, a change to the checks themselves (tests, lint, TS config, `package.json` scripts, `AGENTS.md`), or two failed runs. The card moves to Needs input with the question; type the answer on the card and it goes back to the top of Open with it.
4. **Pause** finishes the cards in flight and starts no new one. **Stop now** (the square) interrupts them; their work stays on their branches. After a crash or quit, projects come back paused with Resume.
5. **While Running, Baton owns `backlog.md`:** board edits become commits on `main`. Add work through the board's Inbox, not by editing the file.
6. **The app is rebuilt:** when a run empties Open after landing something, a project with `platform: macos` in `concept.md` is built from `main` in `Projects/.baton/worktrees/<project>/_build` (`scripts/build.sh`, else Tauri, else electron-builder). The new app replaces the copy that runs and the one in /Applications, and a running app is reopened. Baton itself restarts once no other project is busy. The status bar says how it went.
7. **Usage:** the status bar shows the 5-hour and weekly bars from `claude -p /usage` (every 10 minutes, no model call) and from each run's events, with "as of"; unknown is shown as unknown. Near the limit (85% / 90%, or a warning) nothing new starts until the reset. "Projects at once" in Settings caps how many projects run together.

**Real percentages from your sessions (optional).** Baton reads `~/Library/Application Support/Baton/usage-statusline.json`. A status line script can write it, for example in `~/.claude/settings.json`:

```json
{ "statusLine": { "type": "command", "command": "tee \"$HOME/Library/Application Support/Baton/usage-statusline.json\" | jq -r '.model.display_name'" } }
```

Baton never edits that file itself.

**Testing the runner** without spending usage: set `agentCmd` in `config.json` to a script that reads the prompt on stdin and prints a stream-json `result` line (see `src-tauri/src/runner/tests.rs`).

