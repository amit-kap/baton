# Baton

A personal Mac app: each develop project's backlog is a board (Inbox | Open | WIP | Done | Needs input), and pressing Start lets Claude Code work through the Open cards on its own: one card per branch, verified, merged and pushed.

Vision (Amit, 2026-12-03): a simple UI to automate and speed up the development process.

## Status

A tool in the Projects develop flow (`~/Personal/Projects/_process/develop.md`, section 9). Work is in `backlog.md`; the design of the agent runner is in `docs/runner-design.md`. Next: **B1**, the board for one project.

## Stack

Tauri 2 + React + TypeScript, UI built with Glaze (`@amit-kap/glaze` from npm), like Monocle. macOS on Apple Silicon.

## Rules for any agent working here

1. Read `concept.md`, this file and `backlog.md` first; for runner work also `docs/runner-design.md`.
2. Glaze is the UI library. A missing component, bug or token goes to Glaze's backlog Inbox as one line starting `(from Baton)` (`_process/develop.md` section 11). Never edit Glaze from here.
3. Baton edits other projects' `backlog.md` files: keep their exact format (sections and `- [ ] **ID** \`type\` text` lines), never reorder or drop what it does not understand, and write atomically.
4. When an item is done, remove it from `backlog.md` and update `next`, `open` and `updated` in `concept.md`.

## Run

Filled in by B1 (dev command, build command, where the app lands).
