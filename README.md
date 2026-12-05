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
2. **Tests:** `npm test` (backlog parser, on copies in `fixtures/`) and `cargo test` in `src-tauri/` (project list, atomic write).
3. **Build:** `npx tauri build --bundles app`. The app lands in `src-tauri/target/release/bundle/macos/Baton.app`; drag it to Applications.
4. **Runner data:** `~/Library/Application Support/Baton` (config, usage, state per project, run logs). Set `BATON_HOME` to use another.
5. **Projects folder:** `~/Personal/Projects` by default. Set `BATON_PROJECTS_ROOT` to use another, for example the fixtures:

```bash
cp -R fixtures/projects /tmp/baton-projects && BATON_PROJECTS_ROOT=/tmp/baton-projects npx tauri dev
```

Test on a copy like this; never point a test at a real project's `backlog.md`.

**Using the board:** pick a project in the sidebar; it lists every develop project with its version, phase or kind, open count and next step (the Paused badge is a placeholder until Start / Pause). `+` on Inbox adds a card (Enter adds, Esc closes). Drag cards between columns and groups. Double-click a card, or press Enter on it, to edit its text. Each card has a menu (the `…` on hover, or right-click) with the actions for its column; Delete on a selected card removes it, with Undo in the toast. Dropping a raw Inbox line into Open asks Claude for a type, group and wording (Baton picks the next free ID); nothing is written until you Accept. Only the runner puts cards in WIP and Done. Done shows the latest `changelog.md` lines and is read-only. Drag the sidebar's edge to resize it; the width is kept. The refresh icon under the usage bars asks Claude Code's `/usage` now (no model call) instead of waiting for the 10-minute poll. Edits to `backlog.md` from elsewhere show up at once; a save that finds the file changed underneath is refused and the board reloads.

## Running a project

Start in the board's header makes Baton work through the project's Open cards, top first, one at a time. The design is in `docs/runner-design.md`.

1. **Before the first Start:**
   - `claude auth login` once in Terminal: Baton runs Claude Code on your plan, never an API key.
   - The project's `AGENTS.md` on `main` needs one line `Verify: \`<command>\`` (for example `Verify: \`pnpm verify\``). Without it, Start refuses: that command is what decides whether work lands.
2. **Each card:** its own worktree in `Projects/.baton/worktrees/<project>/<id>` on branch `baton/<id>`, install, the agent, then Baton itself commits, squashes, rebases on `main`, then adds a second commit that updates `backlog.md`, `changelog.md` (the item's title and the work commit's hash) and the concept header, runs Verify, merges into `main` and pushes. Your folder is only ever fast-forwarded, and never if that would touch your uncommitted files (the project shows Blocked; Resume retries).
3. **Needs input:** a question, a red Verify, a change to the checks themselves (tests, lint, TS config, `package.json` scripts, `AGENTS.md`), or two failed runs. The card moves to Needs input with the question; type the answer on the card and it goes back to the top of Open with it.
4. **Pause** finishes the current card. **Stop now** (the square) interrupts it; its work stays on the branch. After a crash or quit, projects come back paused with Resume.
5. **While Running, Baton owns `backlog.md`:** board edits become commits on `main`. Add work through the board's Inbox, not by editing the file.
6. **The app is rebuilt:** when a run empties Open after landing something, a project with `platform: macos` in `concept.md` is built from `main` in `Projects/.baton/worktrees/<project>/_build` (`scripts/build.sh`, else Tauri, else electron-builder). The new app replaces the copy that runs and the one in /Applications, and a running app is reopened. Baton itself restarts once no other project is busy. The header says how it went.
7. **Usage:** the sidebar shows the 5-hour and weekly bars from `claude -p /usage` (every 10 minutes, no model call) and from each run's events, with "as of"; unknown is shown as unknown. Near the limit (85% / 90%, or a warning) nothing new starts until the reset. "At once" caps how many projects run together.

**Real percentages from your sessions (optional).** Baton reads `~/Library/Application Support/Baton/usage-statusline.json`. A status line script can write it, for example in `~/.claude/settings.json`:

```json
{ "statusLine": { "type": "command", "command": "tee \"$HOME/Library/Application Support/Baton/usage-statusline.json\" | jq -r '.model.display_name'" } }
```

Baton never edits that file itself.

**Testing the runner** without spending usage: set `agentCmd` in `config.json` to a script that reads the prompt on stdin and prints a stream-json `result` line (see `src-tauri/src/runner/tests.rs`).

