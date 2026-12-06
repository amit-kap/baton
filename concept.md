---
name: Baton
status: develop
kind: tool
version: 0.1 (build 119)
open: 2
track: personal
platform: macos
interest: Run my develop projects from one app instead of opening a Claude Code session each time
next: "Triage the Inbox: two notes"
repo: https://github.com/amit-kap/baton
source: Amit, 2026-12-03 (from the Projects develop flow)
updated: 2026-12-06
---

# Baton

> For me: a Mac app where each develop project's backlog is a board, and agents work through it on their own when I press Start.

## About

AMIT SAYS (2026-12-03): each project holds its backlog as a board with columns **Inbox | Open | WIP | Done | Needs input**. Items can be added or moved. I can start and pause work on a project, and manage it from the UI instead of opening a Claude Code session each time.

1. **Board per project:** reads and writes the project's `backlog.md` (and `changelog.md` for Done), so agents and the app share one source of truth.
2. **Start / Pause per project:** the app runs Claude Code headless on the Open cards, one item per branch and PR, each in its own git worktree. Done means merged: the agent merges only when the project's verify passes; otherwise the card goes to Needs input with its question.
3. **Several projects at once,** as I choose, with my Claude usage limits always visible.
4. **Needs input** is answered inside the app; the card goes back to Open with the answer.
5. **Later:** replace `map.html`, with ideas, research and develop in one app.

## Vision

AMIT SAYS (2026-12-03): a simple UI to automate and speed up the development process.

## Notes

1. Name: Baton (from the "conductor" direction, 2026-12-03). The name is also used by a public agent-orchestrator app; fine for a personal tool, rename if this ever goes public.
2. Similar products, verified 2026-12-03: Conductor (conductor.build), a Mac app that runs parallel Claude Code sessions in worktrees with diffs, checks and PRs; Baton (Product Hunt "baton-2"), a desktop orchestrator for Claude Code, Gemini and Codex CLI in worktrees. Both are workspace and chat centred, with a person reviewing each diff. The angle here: backlog-driven and autonomous, tied to the Projects files (`backlog.md`, `changelog.md`, the concept header), merged on verify.
3. Stack: Tauri + React with Glaze, like Monocle (decided 2026-12-03; Amit leaves the stack to Claude's pick).

4. Runner design (step 2, the runner): `docs/runner-design.md`, written by Fable 2026-12-03. Its open points start with a half-day spike.

## Decisions
- 2026-12-03: Idea captured; a native app rather than a web page, because a browser page cannot start Claude Code.
- 2026-12-03: Kind: tool, not product (AMIT SAYS: tailored to me, my projects, my way of thinking; maybe open source later). Keep the first version small: the board for one project first, then Start/Pause, then several projects and the usage meter.
- 2026-12-03: Vision given. Stack: Tauri + React + Glaze.
- 2026-12-03: Done means merged and pushed: Baton pushes to `main` automatically after verify; no pull requests; each project's `AGENTS.md` gets a standard `Verify:` line (AMIT SAYS: "the whole purpose is automation").
- 2026-12-03: Each project is Running (Baton owns backlog, merges, pushes; manual sessions add items through Baton's Inbox) or Paused (Amit's regular git flow; Baton only shows the board). Details in `docs/runner-design.md`, section 3.
- 2026-12-03: "build it": moved to the top of Projects as a tool; README, backlog and git repo added.
- 2026-12-06: Version 0.1 (build 107): every develop item has a version and shows it with the build number (`_process/develop.md` section 6).
