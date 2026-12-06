# Baton: backlog
What is left to do. This is a tool (develop.md section 9): a finished item leaves the backlog and gets one line in `changelog.md`.

Key: **B** board, **R** runner (from `docs/runner-design.md` section 8), **U** usage and several projects, **D** design pass (UX and UI), **L** run log and stats.

## Inbox
- [ ] **L1** `feat` Record every item run and project event
  At the end of every item run, on every exit path, append one JSON line to `runs.jsonl` in Baton's home: project, item id, type, attempt, model, effort; start, end and time per phase (sync, worktree, install, agent, rebase, verify, publish, push); outcome and a reason code (`verify_failed`, `install_failed`, `conflict`, `guard`, `no_verdict`, `agent_asked`, `no_change`, `usage_limit`, `stopped`, `crash`); turns, tokens, cost estimate, denied commands, tool-call counts; files and lines changed, rebase rounds; usage % at start and end. Also log Start, Pause, Stop, usage holds and crash recovery. A one-time backfill reads the existing `runs/` folders.
  Also log every Needs input event, because today the question and answer leave `backlog.md` and only git history keeps them (and an item removed by hand keeps no answer at all): project, item id, when asked, the question in full, a cause (`agent_question`, `verify_failed`, `install_failed`, `guard`, `conflict`, `crash`, `env_blocked`), when answered, the answer in full, and how it was resolved (`answered_in_app`, `edited_by_hand`, `removed_by_hand`, `parked`, `obsolete` when the item was already done or no longer needed). A card removed from Needs input without an answer is logged as `removed_by_hand` with an empty answer. Backfill these from the git history of each project's `backlog.md` (`- Question:` and `- Answer:` lines).
  Done when a real run writes a full line, the backfill covers past Baton and Duet runs and their Needs input events, and tests cover each exit path.
- [ ] **L2** `feat` Stats view, per project and for all projects
  Built on `runs.jsonl` (L1): items done, first-try success rate, median time per item, time by phase, top failure reasons linked to the run's logs, and tokens and usage % per item by model. Needs input gets its own panel: count per week and per 10 items run (the number to bring down), split by cause, time waiting for an answer, and a list of each question with its answer, so repeated causes can be fixed at the source. Results by model and effort (first-try success, Needs input rate, Amit's rating from L3, cost) feed back into the model rule: the view proposes changes such as "Duet `bug` items on Haiku fail 40%: move them to Sonnet", and Amit accepts or rejects each.
  Done when the view shows real data in the app.
- [ ] **L3** `feat` Amit rates each finished item
  A Done card gets a quick rating from 1 to 5 (1 bad, 5 good; keys 1–5 on a focused card), plus an optional note on what was wrong (missed the point, wrong look, broke something, too much changed, should not have been done). Every card in Done has the rating, including items done by hand or before Baton and changelog lines with no ID (keyed by the line's commit). It is asked once for new Done cards, on the card and in the status bar, can be skipped, and can be set or changed later on any Done card. It is stored in Baton's home and joined to the item's run in `runs.jsonl` (L1) when there is one. 1 and 2 count as failed in L2. A later fix to the same item counts against the first run.
  Done when any Done card can be rated in the app, the rating is saved, and L2 shows ratings next to the automatic results.
- Done column and Done counter skip changelog lines that have no ID or bold title (29 of Baton's own 45 lines).
- Items at once is tested with fake agents only: run it once with real Claude sessions (two items in flight, then Stop now, a usage hold, and two Blocked items).
- With a free item slot and nothing to pick, the project loop asks git every 2 seconds; make it wait for a backlog change instead.

## Open items

### Design pass
Work in this order: D1 decides what the rest fixes, and D5 polishes only what is final. Skills are in `~/Personal/SharedContext/Skills/`.

## Needs input

## Parked
- Replace `map.html`: ideas, research and develop in one app. After usage and several projects work.
