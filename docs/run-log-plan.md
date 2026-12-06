# Plan: run log, ratings and stats (L1–L3)

Build this by hand in one Claude Code session, not with Baton. It changes the runner Baton itself runs on.

The goal is to make Needs input a number Amit can watch and bring down, and to let real results (checks and Amit's own rating) correct which model and effort each item gets.

## Before you start

1. Read `AGENTS.md`, `DESIGN.md`, `README.md` and `docs/runner-design.md` (sections 4 to 7).
2. Verify after every step: `npm test && npm run build && cargo test --manifest-path src-tauri/Cargo.toml`.
3. Commit after every step, one step per commit, on `main` or one branch for the whole plan.
4. Don't run Baton on the Baton project while this is in progress: the runner code is changing under it.

## What exists today

1. **Runs:** `runner::run_item` (`src-tauri/src/runner.rs:856`) returns an `Outcome`: `Done`, `NeedsInput`, `Interrupted` or `Blocked`. `manager::reap` (`manager.rs`, after line 1010) acts on it.
2. **Run files:** each run writes `~/Library/Application Support/Baton/runs/<project>/<item>/<run-id>/` with `prompt.md`, `events.ndjson`, `verdict.json`, `install.log`, `verify.log`, `agent-stderr.log`. There are 21 runs so far (Baton and Duet).
3. **Needs input:** every path goes through `runner::to_needs_input` (`runner.rs:773`), which writes `- Question: …` under the card. `Manager::answer` (`manager.rs:1084`) moves the card back to Open with `- Answer: …`. Neither is logged anywhere.
4. **Cost and tokens:** the `result` event in `events.ndjson` already has `total_cost_usd`, `num_turns` and `usage`; `read_event` (`runner.rs:448`) ignores them.
5. **Done column:** `parseChangelog` (`src/lib/backlog.ts:627`) skips changelog lines with no ID and no bold title (29 of Baton's 45 lines), and keeps no commit hash.
6. **Model rule:** one fixed string, `MODEL_RULE` (`src/lib/backlog.ts:476`), used by triage and Suggest models. Fable is allowed but never chosen.

## Data files (all in Baton's home)

| File | One line per | Written by |
|---|---|---|
| `runs.jsonl` | item run, or project event | L1 |
| `needs-input.jsonl` | ask, and its resolution | L1 |
| `ratings/<project>.json` | Done item's rating (a map, not a log) | L3 |
| `model-rules/<project>.json` | accepted rule change | L2 |

Every line has `v: 1` (schema version), `project` and `at` (Unix seconds). Writes append under a lock; a bad line is skipped on read, never fatal.

## Step 1: run log (L1, runs)

1. Add `src-tauri/src/runlog.rs` with `RunRecord`, `ProjectEvent` and `append(home, record)`.
2. Give `ItemRun` a timer: record start and end of each phase (sync, worktree, install, agent, rebase, verify, publish, push). Use the phase names `say` already sends.
3. Extend `read_event` to keep `total_cost_usd`, `num_turns`, token counts and the model name from `system/init`; count tool calls and denied commands.
4. Make every exit of `run_item` return a reason code with its outcome: `done`, `verify_failed`, `install_failed`, `conflict`, `guard`, `no_verdict`, `agent_asked`, `no_change`, `usage_limit`, `stopped`, `crash`, `main_moved`, `blocked`. Wrap `run_item` so the record is written once, on every path, including `Err`.
5. Record files and lines changed (`git diff --shortstat`), rebase rounds, attempt, model, effort and usage % at start and end.
6. Log project events from `Manager`: `start`, `pause`, `stop_now`, usage hold start and end, crash recovery (`cleanup_after_crash`).
7. Tests: one per reason code using the fake agent from `manager.rs:1305` (the whole-loop test); each asserts one full line is written.

Done when a real run writes a full line and every exit path has a test.

## Step 2: Needs input log (L1, needs input)

1. Give `to_needs_input` a `cause` argument: `agent_question`, `verify_failed`, `install_failed`, `guard`, `conflict`, `crash`, `no_change`, `main_moved`, `env_blocked`. Each call site in `run_item` passes its own. Append an `ask` line with the question, options (from `verdict.json` when there is one), run id and model.
2. In `Manager::answer`, append a `resolved` line: `how: answered_in_app`, the answer in full, and the wait time.
3. Add a reconciler for changes made outside the app. On each backlog change Baton already notices, compare the Needs input items with the open asks in the log. For each ask whose card left Needs input with no in-app answer:
   - In Open with a new `- Answer:` line → `edited_by_hand`, with that answer.
   - In Parked → `parked`.
   - Its ID now in `changelog.md` → `obsolete` if the line says dropped or not built, else `done_by_hand`.
   - Gone → `removed_by_hand`, empty answer.
4. Write the reconciler as a pure function, `(before backlog, after backlog, changelog) → resolutions`, so step 3 can reuse it.
5. Tests: one per `how`, using backlog strings like those in `bookkeeping.rs`.

Done when asking, answering in the app, and each hand edit write the right lines.

## Step 3: backfill

1. Add a one-time command (a Tauri command plus a Settings button, "Rebuild history") that is safe to run twice: it skips lines already in the logs.
2. **Runs:** read every folder under `runs/`. Take times from file timestamps and `events.ndjson`, cost and tokens from the `result` event, outcome from `verdict.json` and the logs. Mark these lines `backfilled: true`.
3. **Needs input:** for every project in Baton's list, walk `git log -p -- backlog.md` oldest first. Run the step 2 reconciler on each pair of revisions. Use the commit time as `at`.
4. **Cause for old asks:** from the question text: `Install failed` → `install_failed`, `Verify failed` → `verify_failed`, `conflicts` → `conflict`, `Merge it by hand` → `guard`, `failed twice` or `could not finish` → `crash`, `denied` or `couldn't open` → `env_blocked`, else `agent_question`.
5. Check it against what we found by hand on 2026-12-06: 20 asks (Baton 6, Duet 14); 15 environment (12 Duet install, 3 Baton permission denied); D2 later resolved as `obsolete`; C27 still open.

Done when the backfill over Baton and Duet matches those numbers.

## Step 4: every Done line can be identified (prerequisite for ratings)

1. `parseChangelog`: keep every top-level changelog bullet, not only those with an ID or bold title. Read a trailing commit hash (7–40 hex) or `#<PR>` into `DoneEntry.commit`.
2. A rating key per entry: the ID if there is one, else `commit:<hash>`, else `line:<hash of the text>`.
3. Make the Done counter count the same lines.
4. Tests in `backlog.test.ts` with Baton's real `changelog.md`.

Done when all 45+ Baton changelog lines show in Done and each has a stable key.

## Step 5: rate Done items (L3)

1. Store `ratings/<project>.json`: `{ key: { score: 1..5, note?: string, tag?: string, at } }`. Tauri commands `get_ratings` and `set_rating`.
2. **On a Done card:** five small dots or numbers, 1 to 5, with 1 bad and 5 good. Keys 1–5 set the rating on a focused card, and 0 clears it. Follow `DESIGN.md`: neutral until rated, then the value only; no new colours.
3. **In the Done item dialog:** the same scale, plus an optional note and one optional tag: missed the point, wrong look, broke something, too much changed, should not have been done.
4. **Asking once:** when a run lands, the status bar shows "Rate D7?" with the five values and Skip. Skipping marks it skipped; nothing asks again. Any Done card can be rated or changed later.
5. **A later fix counts against the first run:** if a new item says it fixes an earlier one (its body names the ID), offer to lower the earlier item's rating.
6. 1 and 2 count as failed.
7. Update `DESIGN.md` (card anatomy) and `README.md` (Cards).

Done when any Done card, old or new, can be rated in the app and the rating survives a restart.

## Step 6: stats view (L2)

1. **Where:** a Stats view per project (a toggle next to the board in the top bar) and one for all projects (from the sidebar header). Read the `dataviz` skill and `DESIGN.md` before building it.
2. **Read side:** a Rust command, `stats(project | all, range)`, joins `runs.jsonl`, `needs-input.jsonl` and ratings by project and item, and returns ready-made numbers. Keep the maths in Rust and test it there.
3. **Headline numbers:** items done, first-try success, **Needs input per 10 items run** (the main metric, with its trend by week), median time per item, and cost per item.
4. **Needs input panel:** count by cause, time waiting, and the list of each question with its answer and how it was resolved, newest first. Clicking one opens that run's logs.
5. **By model and effort:** a table with runs, first-try success, Needs input rate, average rating, % rated 1–2, and cost.
6. **Time by phase:** where time goes (install, agent, verify…).

Done when both views show real Baton and Duet data in the app.

## Step 7: results feed back into the model rule (L2)

1. Compute proposals from the step 6 table. Only propose when a group (project × type × model) has at least 5 runs. A group whose failure rate (checks failed, Needs input, or rated 1–2) is over 30% → propose one model up. A group on Opus with 100% success and an average rating of 4 or more → propose one model down.
2. Show each proposal in the Stats view with its numbers, for example "Duet `bug` on Haiku: 4 of 9 failed → use Sonnet". Amit accepts or rejects each one; a rejected proposal stays hidden until 5 more runs.
3. Accepted proposals go to `model-rules/<project>.json` and are appended to `MODEL_RULE` in the triage and Suggest-models prompts for that project.
4. Fable stays hand-picked (AMIT SAYS, 2026-12-06): `MODEL_RULE` gets one sentence saying never to suggest Fable, and proposals never move a group to or from Fable.

Done when an accepted proposal changes what Suggest models picks for a matching card.

## Order and size

| Step | Depends on | Size |
|---|---|---|
| 1 Run log | none | large |
| 2 Needs input log | 1 | medium |
| 3 Backfill | 1, 2 | medium |
| 4 Done lines | none | small |
| 5 Ratings | 4 | medium |
| 6 Stats view | 1–3, 5 | large |
| 7 Model feedback | 6 | small |

Steps 1–3 and 4–5 are independent: two sessions can run them side by side.

## When it's finished

1. Add one changelog line each for L1, L2 and L3.
2. Update `README.md` (Stats, rating) and `docs/runner-design.md` (the new files in section 7).
3. Delete this plan.
