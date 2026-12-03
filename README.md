# Baton

A personal Mac app: each develop project's backlog is a board (Inbox | Open | WIP | Done | Needs input), and pressing Start lets Claude Code work through the Open cards on its own: one card per branch, verified, merged and pushed.

Vision (Amit, 2026-12-03): a simple UI to automate and speed up the development process.

## Status

A tool in the Projects develop flow (`~/Personal/Projects/_process/develop.md`, section 9). Work is in `backlog.md`; the design of the agent runner is in `docs/runner-design.md`. Next: **R1**, the runner spike.

## Stack

Tauri 2 + React + TypeScript, UI built with Glaze (`@amit-kap/glaze` from npm), like Monocle. macOS on Apple Silicon.

## Rules for any agent working here

1. Read `concept.md`, this file and `backlog.md` first; for runner work also `docs/runner-design.md`.
2. Glaze is the UI library. A missing component, bug or token goes to Glaze's backlog Inbox as one line starting `(from Baton)` (`_process/develop.md` section 11). Never edit Glaze from here.
3. Baton edits other projects' `backlog.md` files: keep their exact format (sections and `- [ ] **ID** \`type\` text` lines), never reorder or drop what it does not understand, and write atomically.
4. When an item is done, remove it from `backlog.md` and update `next`, `open` and `updated` in `concept.md`.

## Run

Needs Node 24 and Rust (stable). Install once with `npm install`.

1. **Dev:** `npx tauri dev` opens the app with hot reload.
2. **Tests:** `npm test` (backlog parser, on copies in `fixtures/`) and `cargo test` in `src-tauri/` (project list, atomic write).
3. **Build:** `npx tauri build --bundles app`. The app lands in `src-tauri/target/release/bundle/macos/Baton.app`; drag it to Applications.
4. **Projects folder:** `~/Personal/Projects` by default. Set `BATON_PROJECTS_ROOT` to use another, for example the fixtures:

```bash
cp -R fixtures/projects /tmp/baton-projects && BATON_PROJECTS_ROOT=/tmp/baton-projects npx tauri dev
```

Test on a copy like this; never point a test at a real project's `backlog.md`.

**Using the board:** pick a project in the sidebar; it lists every develop project with its version, phase or kind, open count and next step (the Paused badge is a placeholder until Start / Pause). `+` on Inbox adds a card (Enter adds, Esc closes). Drag cards between columns and groups. Double-click a card, or press Enter on it, to edit its text. Done shows the latest `changelog.md` lines and is read-only. Edits to `backlog.md` from elsewhere show up at once; a save that finds the file changed underneath is refused and the board reloads.
