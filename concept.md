---
name: Baton
version: 0.1
repo: https://github.com/amit-kap/baton
---

# Baton

> For me: a Mac app where each develop project's backlog is a board, and agents work through it on their own when I press Start.

## Vision

AMIT SAYS (2026-12-03): "a simple UI to automate and speed up the development process."

## First version
Goal: I can see each develop project's backlog as a board, press Start, and agents work through the open items on their own while my Claude usage limits stay visible.
1. Board per project: each project's `backlog.md` and `changelog.md` show as a board that I can add to and move items on.
2. Start and Pause: the app runs Claude Code on the open items, one item per branch in its own git worktree, and merges only when the project's verify passes.
3. Needs input: when an agent cannot go on, the item shows its question, I answer it in the app, and the item goes back to open.
4. Several projects: I choose which projects run at once, and my usage limits are always visible.
