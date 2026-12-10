# Baton runner — design note (step 2)

Date: 2026-12-03. Scope: the part of Baton that runs Claude Code unattended, per project.
CLI facts were checked against the official docs on 2026-12-03. Anything not confirmed is marked **UNVERIFIED**.

Source keys (all under https://code.claude.com/docs/en/ unless a full URL is given):

- [H] `headless` · [CLI] `cli-reference` · [PM] `permission-modes` · [WT] `worktrees` · [SL] `statusline`
- [SDK] `agent-sdk/typescript` · [COST] `costs` · [ERR] `errors`
- [S1] https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan
- [S2] https://support.claude.com/en/articles/11145838-use-claude-code-with-your-pro-max-or-ultra-plan

## 0. Shape
One loop per project, several projects in parallel. Each item gets its own worktree, on the branch `item/<ID>`. A project works one item at a time (develop process, section 6; the old "up to three" is gone). **The develop process (`../AGENTS.md`, sections 4 to 6 and 8) is the spec; where this note disagrees, the process wins.**
The agent only edits files. The runner (Rust side of Tauri) owns the rest: worktrees, installs, commits, verify, merge, bookkeeping, limits, recovery.

The rule that makes "no review gate" safe: **the agent's "done" is only a claim. The runner's own verify exit code on the exact commit that lands is the truth.**

## 1. Running Claude Code unattended
### Recommendation
Spawn one `claude -p` child per item, with the child's working directory set to the item worktree ([CLI] lists no working-directory flag for a session; `--cwd` there only filters `claude agents`. Use the process cwd).

```bash
claude -p "Implement the backlog item given on stdin. Follow AGENTS.md." \
  --output-format stream-json --verbose --include-partial-messages \
  --json-schema "$(cat verdict.schema.json)" \
  --permission-mode acceptEdits --permission-prompts none \
  --allowedTools "Bash(pnpm *)" "Bash(npm *)" "Bash(npx *)" "Bash(node *)" \
  --disallowedTools "Bash(git push *)" "Bash(git worktree *)" "Bash(git checkout *)" "Bash(git switch *)" \
  --strict-mcp-config --max-turns 150 \
  --session-id "$RUN_UUID" --debug-file "$RUN_DIR/claude-debug.log" \
  < "$RUN_DIR/prompt.md"
```

What each part does, with its source:

1. `-p` runs without the interactive UI; exit code is 0 on success and non-zero on failure [H].
2. `stream-json` gives newline-delimited JSON events; the docs pair it with `--verbose`, and `--include-partial-messages` adds token deltas [H][CLI]. Baton uses the deltas as a liveness signal, not for display.
3. `--json-schema` returns validated JSON in `structured_output` of the result; the field is missing when the run ends without valid output [H][CLI]. Docs show it with `--output-format json`; the combination with `stream-json` is **UNVERIFIED** (the result message type does carry `structured_output` [SDK]).
4. `acceptEdits` auto-approves file edits and `mkdir/touch/mv/cp` inside the working directory only; other shell commands need an allow rule [H][PM].
5. `--permission-prompts none` turns anything that would prompt into a denial and the run continues; needs v2.1.259+ [H][CLI]. Denials are listed in `permission_denials` on the result [H].
6. Writes to protected paths (`.git`, `.claude`, `.husky`, `.npmrc`, `.mcp.json`...) are never pre-approved by allow rules, so they are denied here [PM].
7. Deny rules apply in every mode [PM]. Bash rules match the command text "as written" [CLI], so treat them as guard rails, not a sandbox.
8. `--strict-mcp-config` with no `--mcp-config` skips his user and project MCP servers [CLI]. Saves tokens on every turn.
9. `--max-turns` has no limit by default, print mode only [CLI]. `--max-budget-usd` exists but checks a client-side dollar estimate [CLI]; whether it is meaningful under a Pro login is **UNVERIFIED**, so do not rely on it.
10. `--session-id` takes a UUID [CLI], so Baton knows the session before the first event.

Do **not** use `--bare`: bare mode never reads the OAuth login or keychain and skips CLAUDE.md [H]. Baton needs both.
Without `--bare`, a `-p` run loads CLAUDE.md, hooks and skills like an interactive session and shows no trust dialog [H].

Minimum CLI version: 2.1.302 (from that version a `-p` run with no mode set starts in Manual and denies what needs approval [H]). Baton checks `claude --version` and `claude auth status` (JSON, `authMethod` should be `claude.ai`) at start [CLI].

The agent does not use git. The prompt says: no commit, no branch switch, no push, no dev servers or background commands.
The runner commits whatever is in the worktree after the run ends. This keeps the allowlist tiny.

### Machine-readable verdict
```json
{ "status": "done | needs_input | failed",
  "summary": "one sentence for changelog.md",
  "question": "clear question for Amit, empty unless needs_input",
  "options": ["optional suggested answers"],
  "decisions": 0 }
```

Mapping rules (never "done" by default):

1. `status=done` → runner goes on to its own verify (section 3).
2. `status=needs_input` or `failed` → Needs input, with `question` (or the failure text).
3. No `structured_output`, non-zero exit, `is_error`, or a result subtype other than `success` (`error_max_turns`, `error_during_execution`, `error_max_budget_usd`, `error_max_structured_output_retries` [SDK]) → Needs input: "run ended without a verdict", log attached.
4. Usage-limit rejection is the one exception: the item is requeued, not sent to Needs input (section 4).

Fallback if the schema path proves flaky: the agent writes `.baton/verdict.json` in the worktree (excluded from git). Same rules.

### Stopping
1. Pause = set a flag. The current item finishes; nothing new starts. No signal is sent.
2. Stop now = SIGINT first, which ends the turn cleanly; then SIGTERM, which exits with code 143, kills any running Bash process tree and leaves the turn unfinished [H]. SIGKILL after a 10 s grace.
3. A stopped item is "interrupted": WIP is committed on its branch and the card returns to the top of Open.

### Main risk
The docs say `--bare` will become the default for `-p` in a future release [H]. That would silently drop CLAUDE.md and the subscription login.
Mitigation: pin the CLI version Baton was tested with, read the `system/init` event on every run, and refuse to start after an untested upgrade.

Second risk: a GUI app does not inherit the shell PATH, so `claude`, `node`, `pnpm` may not resolve. Resolve them once through a login shell and store absolute paths.

## 2. Worktrees
### Recommendation
Baton creates worktrees itself with plain git. It does not use `claude --worktree`. Reasons:

1. `--worktree` branches from the remote default branch by default, or from the current HEAD with `worktree.baseRef: "head"` [WT]. Baton fetches before creating each worktree; items start from local `main`, which matches `origin/main` after Baton's pushes unless a push is pending.
2. After a `-p` run Claude Code does not clean up its worktree and leaves its lock in place [WT]. Baton would have to clean up anyway.
3. Baton needs to control the path, branch name and reuse.

Layout and naming:

```
~/Personal/Projects/.baton/worktrees/<project>/<id>/     item worktree, branch item/<ID> (folder lower-cased)
~/Personal/Projects/.baton/worktrees/<project>/_ops/     detached, for backlog-only commits
```

1. The worktree folder is the lower-cased ID; the branch is `item/T9`, as written in `backlog.md`.
2. No plain branch named `item` may exist (a ref cannot be both a file and a folder).
3. Keeping worktrees under `Projects/` keeps parent-folder instruction files in reach, as in a normal session (parent-folder loading is **UNVERIFIED** here; check before relying on it).

Lifecycle:

1. Create: `git -C <project> worktree add -b item/<ID> <path> main`.
2. Reuse: if `item/<ID>` exists locally or on `origin` (a question was asked, or the run was interrupted), the worktree starts from it (the remote one is fetched first) and `main` is merged in.
3. Needs Amit, or cannot pass: commit WIP on the branch, **push the branch**, remove the worktree folder, then write the question (section 3). Disk stays small while Amit thinks.
4. Done: `git worktree remove --force <path>`, `git branch -D item/<ID>`, `git worktree prune`, and the branch on `origin` is deleted.
5. Launch sweep: remove any worktree with no matching entry in the state file (after committing WIP if it has changes).

Dependencies (the runner installs, before the agent starts, so no tokens are spent on it):

1. pnpm projects (Duet): `pnpm install --frozen-lockfile --prefer-offline`. The pnpm store hard-links files, so a new worktree costs seconds and little disk.
2. npm projects: `npm ci --prefer-offline`. Slower and a full copy per worktree. Acceptable for the first runner.
3. Later speed-up for npm: clone the main folder's `node_modules` with APFS copy-on-write (`cp -c -R`) when the lockfile hash matches. Read-only on his folder.
4. Never symlink `node_modules` from his folder. An agent adding a package would then change his checkout.
5. Reinstall whenever the lockfile changes (after the agent's work, or after a rebase).

Two projects at once: separate repos, worktrees and child processes. They share only the Claude account limit (section 4) and CPU. Default cap: 2 running projects on Pro, editable.
Within one project the loop works one item at a time by default.

**One item at a time (T9).** The loop takes the first item in Open items, in file order, whose last `Question:` has no `Answer:`; until T1 has landed (gone from `backlog.md`, in `changelog.md`) only T1 is taken. `maxItems` is still stored but ignored. Projects run in parallel.

Before any work on a project, and again before each item: fetch, push the commits on `main` that GitHub lacks, and refuse a folder with uncommitted files (state `Stopped`, message `uncommitted files: a, b`; nothing is touched). The runner never commits a folder's own `backlog.md` any more.

The land lock and the short repo lock (publish, backlog commits, fetch/push, worktree add/remove) stay. A project holds one parallel-projects slot while an item runs. Pause, a usage hold, Blocked or an error start nothing new; Stop now interrupts the item.

Never touching his folder: every Baton git command with a working tree runs in a Baton worktree. The single exception is the fast-forward in section 3.

### Main risk
Relative paths that leave the repo break in a worktree, because the folder depth differs. Checked 2026-12-03: Duet and the personal website install Glaze from npm (`@amit-kap/glaze`, pinned), not by a relative path, so this is not a risk today.
Second risk: gitignored files such as `.env` are missing in a new worktree. Copy a per-project list at creation (same idea as `.worktreeinclude` [WT]).

## 3. Merge safety
### What "verify passed" means
The runner runs the project's verify command itself, in the item worktree, and checks exit code 0. The agent's own verify run does not count.

1. The verify command is read from `AGENTS.md` **on `main`**, not from the worktree. Convention: one line `Verify: \`pnpm verify\``. No line, no Start.
2. Verify runs on the final commit: rebased on current `main`, with the bookkeeping edits already in it. The tree that was verified is the tree that lands.
3. Verify has its own timeout (default 15 min) and its output goes to `verify.log`.

Safety-net guard (cheap, replaces the human gate): if the diff changes `package.json` scripts, lint/test/TS/CI config, `AGENTS.md`, or deletes test files, the item goes to Needs input ("this change touches the checks") instead of merging.

### Sequence after the agent says done
All steps run in the item worktree, under the repo lock from step 6 on.

1. `git add -A && git commit` (runner commits the agent's work, a plain commit: the project's own hook skips branches other than `main`).
2. Squash the work to one commit, then `git rebase main`. On conflict: abort, Needs Amit.
3. Fold the bookkeeping into that same commit: `git reset --soft main`, remove the item from `backlog.md`, add `- **ID** \`type\` Title: <one sentence from the agent's summary>.` at the top of `## Unreleased` in `changelog.md`, commit as exactly `<ID> <type>: <Title>` (e.g. `T9 bug: Title`). **The check runs as this commit's pre-commit hook** (`core.hooksPath` to a generated `.git/baton-hooks`, running `Develop/check.mjs --staged`; no commit uses `--no-verify`). The `concept.md` header is written only when the item is the last of its milestone: the same commit then removes the heading and goal, sets `version` (M1 gives 1.0, a later milestone 0.1 more) and releases `## Unreleased`. The guard runs on the staged diff first.
4. Reinstall if the lockfile changed. Run verify. The check or verify failing is a fix round: the work is put back (`reset --hard` to the work commit), the agent runs again with the failure text in its prompt, up to three rounds per item per run. After the third: Needs Amit with the tail of `verify.log`.
5. Take the repo lock. If `main` moved since step 2, release and go back to step 2 (max 3 rounds).
6. Publish commit `C` (below), push `main`, delete `item/<ID>` locally and on `origin`, clean up.

The commit has no trailers. Recovery asks whether `main` has a subject that starts with the ID.

### Publishing to `main` and his checkout
`main` is checked out in his own folder, so Baton cannot check it out elsewhere. Two cases:

1. His folder is on `main`: `git -C <project> merge --ff-only C`. Git updates his files, and refuses atomically if that would overwrite uncommitted or untracked files of his.
2. His folder is on another branch: `git update-ref refs/heads/main C <old-main>` (compare-and-swap; his files are not touched).

If case 1 is refused, nothing is lost. The card shows "Merged work is waiting: your uncommitted changes in `<file>` block it", the project loop pauses, and Baton retries when the folder changes.
Never use `update-ref` while he is on `main`: his folder would then show the merge as phantom reverse changes.

This fast-forward is the only write Baton ever makes in his folder. It is the same thing a `git pull` would do.

### Backlog writes use the same path
Every backlog-only change is one commit through `runner::backlog_action` (the `_ops` worktree, the check as its hook, published the same way, pushed): the question on a failed item is `Backlog: question on <ID>`; the UI's actions (`Backlog: add`, `open`, `answer`...) use it too. A failed or asking item does not leave Open items: it stays where it is and gets a `Question:` line.
"In progress" is not committed. It is shown from Baton's state (a live run exists).

### Lock
One mutex per repo inside the app, plus a lock file `<project>/.git/baton.lock` (flock) for a crashed or second instance. It covers "check main, publish". Item merges and backlog commits both take it.

### Push
Decided by Amit 2026-12-03: **Baton pushes automatically.** Automation is the point; a manual push step would undo it.

1. Order per card: verify passes on the rebased squash commit → merge into local `main` → `git push origin main`.
2. Before pushing, `git fetch origin`. If `origin/main` moved, rebase the squash commit onto it, re-run verify, then push. If the rebase or verify fails, the card goes to Needs input and nothing is pushed.
3. Push runs as Amit with his own SSH setup (keys in ssh-agent / macOS Keychain). It must never wait on a prompt: run with `GIT_SSH_COMMAND="ssh -o BatchMode=yes"`. If auth fails, the project shows "Push failed" with the error and pauses; merged commits stay local until the next successful push.
4. No pull requests: the change goes straight to `main` (also decided 2026-12-03). The changelog line is `- **ID** \`type\` Title: one sentence.` with no hash, and the commit subject is `ID type: Title`.
5. Offline: merges continue locally; pushes retry on the next card and on reconnect.

### Working by hand next to Baton
Decided with Amit 2026-12-03. Each project is either **Running** or **Paused**, and that decides who owns its flow.

1. **Running:** Baton owns the project's flow: `backlog.md`, merges into `main`, pushes. Amit can still work in his own Claude Code session, but adds new items through Baton's Inbox (the app, or `/pipeline add`) rather than editing `backlog.md` by hand.
2. **Paused:** the project is fully Amit's, with the regular process: his branches, merges, pushes and backlog edits. Baton shows the board and does nothing.
3. **Start after manual work:** Baton picks up from whatever state `main` and `backlog.md` are in (it fetches first).

Where the two meet while Running:
1. **`main` moves under him.** Baton pushes from its own worktree and never touches his checkout when it has uncommitted work; his session sees `origin/main` ahead and pulls, as with a teammate.
2. **He pushes first.** Baton fetches, rebases the card onto his commits and re-verifies before pushing. A conflict sends the card to Needs input; his work wins.
3. **Awareness:** a Running project shows a warning when Baton sees uncommitted changes or unpushed commits in his checkout.

### Main risk
Verify is only as strong as the project's tests, and green tests do not prove the feature is right. The guard above stops the agent from weakening the checks; it does not create missing tests.
Second risk: he edits `backlog.md` by hand without committing, which blocks every fast-forward. Mitigation: add and reorder through Baton (it commits at once), and offer "commit my backlog edits" on the blocked card.

## 4. Usage limits
### What the docs give
Plainly: **I found no documented command, file or API that lets another app read the plan's 5-hour and weekly usage on demand.** The documented places are:

1. The interactive `/usage` screen: plan usage bars for subscribers [COST]. Also claude.ai Settings > Usage [COST].
2. Status line input: the script gets `rate_limits.five_hour` and `rate_limits.seven_day`, each with `used_percentage` (0–100) and `resets_at` (Unix seconds). Pro/Max/Ultra only, only after the first API response of a session, and each window can be absent [SL].
3. Stream event `rate_limit_event` with `status` (`allowed`, `allowed_warning`, `rejected`), optional `resetsAt`, `utilization`, `overageEnabled` [SDK]. It is described as emitted when the session meets a rate limit, so it is not a steady feed. It does not name the window.
4. Error text "You've hit your session limit" / "You've hit your weekly limit" [ERR][COST], and retry events `system/api_retry` with `error: "rate_limit"` [H].

Billing facts: `claude -p` on a plan login draws from the subscription limits [S1]. Pro has a five-hour session limit and a weekly limit, shared between Claude and Claude Code [S2]. So chat use in claude.ai also moves these numbers.

### Recommendation (honest fallback, three layers)
1. **From Baton's own runs (always on).** Parse `rate_limit_event`, `api_retry` and limit errors from each run's stream. That the CLI's `stream-json` output carries `rate_limit_event`, and how often, is **UNVERIFIED**: first spike of the build.
2. **Status line tap (opt-in, gives the real percentages).** A user-level status line script that also writes the `rate_limits` object to `~/Library/Application Support/Baton/usage.json`. It only refreshes while Amit has an interactive Claude Code session open (a status line in `-p` runs is **UNVERIFIED**; assume none). Baton shows him the settings snippet; it does not edit `~/.claude/settings.json` on its own.
3. **Spike:** `claude -p "/usage"`. The SDK reference says the output of commands like `/usage` sent as a prompt arrives as an assistant message [SDK]. Whether it includes the plan bars is **UNVERIFIED**.

Not recommended: calling claude.ai's private usage endpoint with his login token. Undocumented and fragile.
UI: two bars (5-hour, weekly), reset times, and always "as of HH:MM · source". When there is no fresh number, show "unknown", never a guess.

### Policy near a limit
The limit is per account, so the policy is global across projects.

1. 5-hour ≥ 85% or weekly ≥ 90% (editable), or any `allowed_warning`: finish current items, start nothing new, show "Holding: near limit, resets HH:MM".
2. `rejected` or a limit error mid-item: commit WIP, mark the run interrupted, put the card back at the top of Open. Not Needs input.
3. All running projects go to "Waiting for limit" and resume on their own at `resetsAt` + 2 min (or the reset time parsed from the message).
4. If usage credits are on (`overageEnabled` [SDK]), stop at the limit anyway. Baton never spends credits on its own.
5. Make sure `ANTHROPIC_API_KEY` is not in the child's environment, so runs stay on the plan (precedence is **UNVERIFIED**; removing it is harmless).

### Main risk
Usage numbers will sometimes be stale or missing, so Baton may start an item it cannot finish. Cost of that: one interrupted run that resumes after the reset. Acceptable.

## 5. Failure handling
### Recommendation
| Case | Detection | Action |
|---|---|---|
| Crashed run | child exits non-zero, no verdict | commit WIP, attempt+1, card to top of Open; second failure → Needs input with log |
| Hung run | no stream event for 10 min, or item wall clock > 90 min | SIGINT → SIGTERM → SIGKILL on the process group, then as crashed |
| Hung verify/install | own timeouts (15 / 10 min) | kill process group → Needs input with log tail |
| Mac sleep | wake notification, or clock jump > 2 min between ticks | reset stall timers, 3 min grace; if the child died, as crashed |
| App quit | quit handler | ask: "Finish current items" (default) or "Stop now" |
| App crash | on next launch: state says running | recovery below |

Notes:

1. Liveness: a running tool emits a `tool_progress` heartbeat every 30 s in the main conversation [SDK], and partial messages cover model output. Silence for 10 min is a real stall.
2. A `-p` run can wait up to 10 minutes for background work at exit [H]. The prompt forbids background commands; the wall clock catches the rest.
3. Claude Code already retries transient API failures up to 10 times with backoff [ERR], so short network drops after wake need no Baton logic.

Preventing sleep: while any project runs, hold `caffeinate -i -w <baton pid>` (later: an IOPMAssertion `PreventUserIdleSystemSleep` from Rust). This stops idle sleep only.
Closing the lid on battery still sleeps the Mac. Baton treats that as a pause it recovers from.

Recovery on launch, per project, from the state file:

1. Kill any leftover child recorded in state (pid + start time must match).
2. Phase `agent`, `committing` or `verifying`: commit WIP, mark the run interrupted, card to top of Open.
3. Phase `merging`: if `main` has a commit whose subject starts with the ID, finish cleanup and mark Done. Otherwise redo from the rebase step.
4. Projects that were running come back **paused**, with a banner "Resume?". Baton never starts spending usage on launch without a click.

Log per run, opened from the card:

```
~/Library/Application Support/Baton/runs/<project>/<id>/<runId>/
  prompt.md  events.ndjson  verify.log  verdict.json  meta.json  claude-debug.log
```

The card shows a timeline built from `events.ndjson` (tool calls, denials, final message) and a button to open the folder. Keep the last 20 runs per project.

### The run report
When a project's run ends (nothing left to build, a failure, pause or Stop), the manager writes a plain-text report: items landed, items with a question (all `Question:` lines without an answer), the Inbox count, open items left, anything not pushed (commits on `main`, `item/*` branches), why it stopped, and the closing question "What should I do differently next time?". It is stored as a `run_report` event in `runs.jsonl`, in the project state (`report`), and its first line summary is the state message.

### Main risk
A resumed item starts a fresh run on a half-finished branch and may redo or misread earlier work. Mitigation: whenever the branch already holds work (a failed attempt, a usage limit or Stop), the prompt says so and lists it with `git diff --stat main...HEAD`. A limit or Stop does not count as an attempt, so this does not depend on the attempt number.
Resuming the same session with `--resume <session-id>` [H] is a later optimisation.

## 6. Card lifecycle
```
            add (UI)              triage (Amit / pipeline skill)
  [Inbox] ───────────────────────────────► [Open] ◄──────────────────────────┐
                                             │ Start, top item               │
                                             ▼                               │
                          ┌──────────── [WIP] ────────────┐                  │
                          │ worktree → install → agent    │                  │
                          │ → commit → rebase → verify    │                  │
                          └──┬──────────┬──────────────┬──┘                  │
              verify ok,     │          │ needs_input, │ crash / stop /      │
              guard ok       │          │ failed,      │ usage limit         │
                             ▼          │ verify red,  │ (interrupted,       │
                      (merge pending)   │ guard hit,   │  attempt+1)         │
        his folder      │       ▲       │ 2nd crash    └─────────────────────┤
        blocks ff ──────┘       │       ▼                                    │
                             ff ok   [Needs input] ── Amit answers in app ───┘
                                │        (question in backlog.md)
                                ▼
                             [Done]  = squash commit on main, changelog line
```

Pause only affects the arrow out of Open: the item in WIP runs to one of its exits.

## 7. Minimal persisted state
The repo stays the source of truth for content. Baton stores only what git and the md files cannot tell it.

Location: `~/Library/Application Support/Baton/`. Format: JSON with `schemaVersion`, written atomically (temp file + rename).

1. `config.json`: projects root, per project `{enabled, model, maxTurns, allowedTools, envFilesToCopy}`, limit thresholds, max parallel projects, resolved tool paths, tested CLI version.
2. `projects/<project>.json`: `mode` (`stopped | running | pausing | waitingLimit | blocked`), and `current` = `{itemId, runId, sessionId, phase, attempt, branch, worktree, baseSha, pid, pidStartedAt, startedAt}` or null; `running` = every item in flight, oldest first (`current` is the first), and launch recovery cleans each one; `maxItems` (1–3); `mergePending` = `{itemId, commit}` or null. Ship runs once, after the last item ends.
3. `usage.json`: `{fiveHour: {pct, resetsAt}, sevenDay: {pct, resetsAt}, asOf, source}`.
4. `runs/...`: the per-run folders from section 5.
5. `runs.jsonl`: one line per item run (reason code, phase times, cost, tokens, model, effort, usage) and per project event (start, pause, stop, usage hold, crash recovery).
6. `needs-input.jsonl`: one line per ask (cause, question, options, run) and per resolution (how, answer, wait).
7. `ratings/<project>.json`: a Done item's rating by key (ID, `commit:<hash>` or `line:<hash>`): score 1 to 5, note, tag, skipped.
8. `model-rules/<project>.json`: model proposals accepted and rejected; accepted ones go into the Suggest models and triage prompts.

Every log line has `v` (schema version), `project` and `at` (Unix seconds); writes append under a lock and a bad line is skipped on read. Settings > Runner > Rebuild history fills both logs in from the run folders and each project's `backlog.md` history.

Not stored: card text, order, questions, answers, done history (they live in `backlog.md` and `changelog.md` on `main`). Existing `item/*` branches and worktrees are read from git on launch.

## 8. Runner build order
1. Spike (half a day, decides sections 1 and 4): one real `claude -p` run with the flags above. Confirm `structured_output` with `stream-json`, see whether `rate_limit_event` appears, try `claude -p "/usage"`.
2. Run one item by hand-picked ID: worktree, install, agent, events to `events.ndjson`, verdict parsing. No merge yet.
3. Runner verify + squash + rebase + publish, with the repo lock and both publish cases. Test with a dirty folder on `main`.
4. Bookkeeping edits (backlog, changelog) inside the squash commit; safety-net guard.
5. Project loop: Start, Pause, top-of-Open selection, Needs input commits, answer flow.
6. State file, launch recovery, timeouts, stall watchdog, `caffeinate`.
7. Usage: stream parsing, global hold/resume policy, the two bars with "as of"; then the optional status line tap.
8. Run log view on the card; auto-push after each merge, with a "Push failed" state that pauses the project.
9. Second project in parallel; max-parallel setting.

## 9. Spike results (R1, 2026-12-03, CLI 2.1.318, Pro login)
Checked with real `claude -p` runs on throwaway repos. These replace the UNVERIFIED marks above.

1. **Verdict:** `--json-schema` works with `stream-json`. The `result` event carries `structured_output`; `subtype: success`, `terminal_reason: completed`.
2. **Guard rails:** a compound Bash command containing `git commit` and `git push` was denied as a whole and listed in `permission_denials`; the run went on and ended normally.
3. **Usage events:** two `rate_limit_event`s per run. `rate_limit_info.unifiedWindows` holds both windows: `five_hour` and `seven_day`, each `{utilization 0–1, resetsAt, status}`. The top-level `status` is `allowed_warning` from 75% of the week (`surpassedThreshold: 0.75`).
4. **Policy change from section 4:** `allowed_warning` alone no longer holds (it would stop all work for days at 75% of the week). Baton holds at its own thresholds (85% / 90%) or on `rejected`.
5. **`/usage` in `-p`:** works and makes no model call. `result` text has `Current session: N% used` and `Current week (all models): N% used`, with reset times as local text. Baton polls it every 10 minutes for the bars; the status line tap is optional.
6. **Hooks and CLAUDE.md** load without `--bare` (`hook_started` in the stream). The default model is used (`system/init` shows it).
7. **End to end:** one card through Baton's runner with the real agent: done, verified, merged, pushed, in 11 s (`runner::tests::real_agent_lands_a_card`, run by hand with `--ignored`).

