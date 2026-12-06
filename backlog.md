# Baton: backlog
What is left to do. This is a tool (develop.md section 9): a finished item leaves the backlog and gets one line in `changelog.md`.

Key: **B** board, **R** runner (from `docs/runner-design.md` section 8), **U** usage and several projects, **D** design pass (UX and UI), **L** run log and stats (built by hand, not in this backlog; done, see the changelog).

## Inbox
- Items at once is tested with fake agents only: run it once with real Claude sessions (two items in flight, then Stop now, a usage hold, and two Blocked items).
- With a free item slot and nothing to pick, the project loop asks git every 2 seconds; make it wait for a backlog change instead.

## Open items

- [ ] **R7** `chore` Stop reading kind and phase
  The contract has no `kind` and no `phase` in the concept header. `find_projects` and the added-projects path (`src-tauri/src/lib.rs`) still read both into `Project`.
  Remove both fields from the struct, the scan, the TypeScript type, the mock data and any screen that shows them.
  Leave the runner's own item phases (agent, verifying, merging) alone: they are a different thing.
  Done when: nothing reads `kind` or `phase` from a concept header, and the tests and the build pass.
- [ ] **V1** `feat` Show version and build in the app
  Show "Baton 0.1 (build N)" in its About box (the bracketed number there is the build number, not a copy of the version). The version is `MAJOR.MINOR` from `concept.md` (manifests get `MAJOR.MINOR.0`); the build number is `git rev-list --count main`, computed at build time and never stored (`_process/develop.md` section 3).
- [ ] **V2** `feat` Raise the version when a milestone ends
  When the last item of a milestone in a project's backlog is done, Baton raises that project's version by 0.1 (`version:` in concept.md, and the manifest's `MAJOR.MINOR.0`), tags the repo and removes the milestone from Milestones. In `changelog.md` it renames `## Unreleased` to `## <version> (<date>)` and adds a new, empty `## Unreleased` above it. 1.0 and major steps stay Amit's call (`_process/develop.md`, Version and The changelog).

### Design pass
Work in this order: D1 decides what the rest fixes, and D5 polishes only what is final. Skills are in `~/Personal/SharedContext/Skills/`.

## Needs input

## Parked
- Replace `map.html`: ideas, research and develop in one app. After usage and several projects work.

## Milestones
