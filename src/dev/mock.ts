/**
 * A pretend backend for `npm run dev` in a plain browser (no Tauri): every
 * command in lib/api.ts answered from memory, with a runner that walks an item
 * through its phases. Loaded only in dev, only outside the app, so the UI and
 * each of its states can be seen and tested without the real runner.
 *
 * `?scene=empty` shows no projects, `?scene=error` a failing projects folder.
 */
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import type { Config, Current, Mode, Project, ProjectState, Stamp, Usage } from "../lib/api";
import { addToInbox, deleteCard, moveCard, parseBacklog, parseChangelog } from "../lib/backlog";
import type { AcceptedRule, Proposal } from "../lib/proposals";
import type { Stats, StatsRange } from "../lib/stats";
import { mergeRating, type PendingRating, type RatingInput, type Ratings } from "../lib/ratings";

const now = () => Math.floor(Date.now() / 1000);
const scene = new URLSearchParams(location.search).get("scene") ?? "";

// ---------- projects ----------

const ROOT = "/mock/Projects/Develop";

const DUET_BACKLOG = `# Backlog

## Inbox
- **T31** \`bug\` Color picker jumps on kind switch
  The colour picker jumps when I switch from solid to gradient near the bottom of the window.
  Done when: the picker keeps its place when the fill kind changes.
- **T32** \`feat\` Export a frame as SVG
  Paper has it and I miss it. Needs the text to stay as text.
  Done when: a frame exports as an SVG with live text.
- **T33** \`bug\` כפתור "שכפל" לא עובד על קבוצה
  The duplicate button does nothing on a group.
  Done when: duplicating a group makes a copy.

## Open items
- **T25** \`bug\` Dragged node lands under later siblings
  The drag lift still leaves a dragged node under later siblings when its stacking-context frame has no position.
  Done when: a drag keeps the node on top.
- **T26** \`bug\` Flex on an imported image does nothing
  Adding flex to an imported image has no effect.
  Done when: flex on an imported image lays it out.

### M1 v1
Goal: A designer can draw, edit and export a frame.
- **T27** \`feat\` A line primitive
  A tool that draws a straight line. May instead wait for the pen tool.
  Done when: the line tool draws a straight line on the canvas.
- **T28** \`ux\` Marquee select inside a frame
  Dragging inside a frame selects the nodes it touches.
  Done when: a marquee inside a frame selects its nodes.
- **T29** \`ux\` Keep Pages collapsed while the file is open
  The Pages list opens again after every edit.
  Done when: a collapsed Pages list stays collapsed while the file is open.
  Question: Should the collapsed state also survive closing the file? Options: Yes, store it in the file / No, per session only.
- **T30** \`bug\` Fill picker jumps on kind switch
  The fill picker moves when the kind changes.
  Done when: the picker stays in place.
  Question: Verify failed twice: \`pnpm verify\` exits 1 in canvas.spec.ts. Want me to try once more with Opus, or will you look?

### M2 Sharing
Goal: Two people can work in one file.
- **T34** \`feat\` Share a file by link
  A link opens the file read only.
  Done when: the link opens the file in a browser.

## Parked
- **T35** \`feat\` Replace the old theme editor
  The old editor is still in the Theme tab.
  Done when: the new editor replaces it.
`;

const DUET_CHANGELOG = `# Changelog

## Unreleased
- **T24** \`bug\` Snap lines stay after a cancelled drag: they are cleared on Escape.
- **T23** dropped: the line height work moved into the text item.
- **T21** \`ux\` Wider hit area on the layer chevron: 24 px instead of 16.

## 1.3 (2026-12-04)
- **T14** \`feat\` Recent files on Home: the last eight, newest first.
- **T13** \`bug\` Line height reset on paste: pasted text keeps the node's line height.
`;

const BATON_BACKLOG = `# Backlog

## Inbox
- **T9** \`feat\` Record every item run and project event
  At the end of every item run, on every exit path, append one JSON line to runs.jsonl.
  Done when: a run leaves one line in runs.jsonl.

## Open items

### M1 v1
Goal: I can see each project as a board and press Start.
- **T4** \`ux\` Rebuild the projects sidebar
  The sidebar lists every project with its state.
  Done when: the sidebar shows each project's state.
- **T5** \`ux\` Top bar and counters row
  The top bar shows the branch and the counters.
  Done when: the top bar shows both.

## Parked
`;

const EMPTY_BACKLOG = `# Backlog

## Inbox

## Open items

## Parked
`;

const boards: Record<string, { backlog: string | null; changelog: string | null; branch: string | null; build?: number | null }> = {
  [`${ROOT}/duet`]: { backlog: DUET_BACKLOG, changelog: DUET_CHANGELOG, branch: "main", build: 412 },
  [`${ROOT}/baton`]: { backlog: BATON_BACKLOG, changelog: "# Changelog\n\n## Unreleased\n- **T3** `ux` Keyboard-opened dialogs appear instantly: they skip the fade.\n", branch: "ui-v2" },
  [`${ROOT}/glaze`]: { backlog: EMPTY_BACKLOG, changelog: null, branch: "main" },
  [`${ROOT}/monocle`]: { backlog: DUET_BACKLOG, changelog: DUET_CHANGELOG, branch: "main" },
  [`${ROOT}/personal-website`]: { backlog: EMPTY_BACKLOG.replace("## Open items\n", "## Open items\n- **T1** `feat` Case study page for Duet\n  A page that tells how Duet was built.\n  Done when: the page is live.\n- **T2** `ux` Hero video poster frame\n  The hero shows a blank frame before the video loads.\n  Done when: a poster frame shows first.\n"), changelog: null, branch: "feature/a-very-long-branch-name-that-keeps-going" },
  [`${ROOT}/doctors-template-website`]: { backlog: null, changelog: null, branch: null },
};

const project = (folder: string, name: string, extra: Partial<Project> = {}): Project => ({
  name,
  folder,
  path: `${ROOT}/${folder}`,
  version: "1.3",
  repo: `https://github.com/mock/${folder}`,
  build: 412,
  pushed: now() - 3600,
  branch: boards[`${ROOT}/${folder}`]?.branch ?? null,
  backlogChanged: now() - 60 * 7,
  added: false,
  ...extra,
});

let projects: Project[] = [
  project("duet", "Duet"),
  project("baton", "Baton", { version: "0.1", build: 12, backlogChanged: now() - 86400 * 2 }),
  project("glaze", "Glaze", { version: "0.5", build: 96, backlogChanged: now() - 86400 * 9 }),
  project("monocle", "Monocle", { version: "1.0", build: 57, backlogChanged: now() - 3600 * 5 }),
  project("personal-website", "Personal website with a long name that will not fit", { version: null, backlogChanged: now() - 86400 * 40 }),
  project("doctors-template-website", "אתר תבנית לרופאים", { version: null, backlogChanged: null }),
];
let hidden: Project[] = [project("record-player", "Record player")];

// ---------- runner ----------

const PHASES = ["start", "sync", "worktree", "install", "agent", "commit", "rebase", "bookkeeping", "verify", "publish", "push"];
const DETAILS = [
  "Reading src/canvas/drag.ts",
  "Searching for stacking-context handling",
  "Editing src/canvas/lift.ts",
  "Running pnpm test canvas",
  "2 tests failed; reading the output",
  "Editing src/canvas/lift.ts",
  "Running pnpm test canvas",
];

const states: Record<string, ProjectState> = {};
const stateOf = (path: string): ProjectState =>
  (states[path] ??= { path, mode: "stopped", current: null, running: [], maxItems: 1, blockedItem: null, message: null, resumeOffer: false, waitUntil: null });

const setRunning = (s: ProjectState, items: Current[]) => {
  s.running = items;
  s.current = items[0] ?? null;
};

const changed = () => void emit("runner-changed");
const timers: Record<string, ReturnType<typeof setInterval>> = {};

function nextItems(path: string, count: number, skip: string[]): string[] {
  const src = boards[path]?.backlog;
  if (!src) return [];
  return parseBacklog(src)
    .cards.filter((c) => c.column === "open" && c.id && !skip.includes(c.id))
    .slice(0, count)
    .map((c) => c.id!);
}

function finish(path: string, id: string) {
  const b = boards[path];
  if (!b?.backlog) return;
  const card = parseBacklog(b.backlog).cards.find((c) => c.id === id);
  if (!card) return;
  b.backlog = deleteCard(b.backlog, card);
  const line = `- **${id}** \`${card.type ?? "feat"}\` ${card.text}: landed by the mock runner.\n`;
  b.changelog = (b.changelog ?? "# Changelog\n\n## Unreleased\n").replace(/## Unreleased\n/, `## Unreleased\n${line}`);
  if (!b.changelog.includes(line)) b.changelog += line;
  void emit("board-changed", path);
}

function tick(path: string) {
  const s = stateOf(path);
  const kept: Current[] = [];
  for (const c of s.running) {
    const i = PHASES.indexOf(c.phase);
    if (c.phase === "agent") {
      const step = DETAILS.indexOf(c.detail);
      if (step < DETAILS.length - 1) {
        kept.push({ ...c, detail: DETAILS[step + 1] });
        continue;
      }
    }
    if (i === PHASES.length - 1) {
      finish(path, c.itemId);
      continue;
    }
    kept.push({ ...c, phase: PHASES[i + 1], detail: PHASES[i + 1] === "agent" ? DETAILS[0] : "" });
  }
  if (s.mode === "running") {
    for (const id of nextItems(path, s.maxItems - kept.length, kept.map((c) => c.itemId))) {
      kept.push({ itemId: id, phase: "start", detail: "", attempt: 1, startedAt: now() });
    }
  }
  setRunning(s, kept);
  if (!kept.length) {
    s.mode = "stopped";
    s.message = s.mode === "stopped" ? null : s.message;
    clearInterval(timers[path]);
    delete timers[path];
  }
  changed();
}

function start(path: string) {
  const s = stateOf(path);
  s.mode = "running";
  s.message = null;
  s.resumeOffer = false;
  if (!timers[path]) timers[path] = setInterval(() => tick(path), 2500);
  tick(path);
}

// A scene worth looking at: one project mid-run, one blocked, one holding.
function seed() {
  const duet = stateOf(`${ROOT}/duet`);
  duet.mode = "running";
  duet.maxItems = 2;
  setRunning(duet, [
    { itemId: "T25", phase: "agent", detail: DETAILS[2], attempt: 2, startedAt: now() - 60 * 14 },
    { itemId: "T26", phase: "verify", detail: "", attempt: 1, startedAt: now() - 60 * 3 },
  ]);
  timers[duet.path] = setInterval(() => tick(duet.path), 4000);
  const monocle = stateOf(`${ROOT}/monocle`);
  monocle.mode = "blocked";
  monocle.blockedItem = "T24";
  monocle.message = "Your folder has uncommitted changes in src/app.ts";
  const web = stateOf(`${ROOT}/personal-website`);
  web.mode = "waitingLimit";
  web.message = "5-hour limit at 86%";
  web.waitUntil = now() + 3600;
  stateOf(`${ROOT}/baton`).resumeOffer = true;
}

let usage: Usage = {
  fiveHour: { pct: 86, resetsAt: now() + 3600 },
  sevenDay: { pct: 41, resetsAt: now() + 86400 * 3 },
  asOf: now() - 120,
  source: "/usage",
  warningUntil: null,
};
let config: Config = { schemaVersion: 1, maxParallel: 2, fiveHourHold: 85, weeklyHold: 90, agentCmd: "" };

// ---------- stores ----------

const models: Record<string, Record<string, { model?: string; effort?: string }>> = {
  [`${ROOT}/duet`]: { "*": { model: "sonnet", effort: "medium" }, T25: { model: "opus", effort: "high" }, T35: { model: "haiku", effort: "low" } },
};
const created: Record<string, Record<string, number>> = {
  [`${ROOT}/duet`]: { T25: now() - 86400 * 3, T26: now() - 86400 * 2, T27: now() - 3600 * 30, T28: now() - 3600 * 5, T34: now() - 86400 * 12, T29: now() - 86400 * 4, T30: now() - 86400, T4: now() - 86400 * 6, T24: now() - 86400 * 8 },
};
const updated: Record<string, Record<string, Stamp>> = {};
const ratings: Record<string, Ratings> = {};

// ---------- model proposals ----------

const PROPOSALS: Proposal[] = [
  { project: "duet", itemType: "bug", from: "haiku", to: "sonnet", runs: 9, failed: 4, avgRating: null, key: "bug:haiku" },
  { project: "baton", itemType: "feat", from: "opus", to: "sonnet", runs: 6, failed: 0, avgRating: 4.5, key: "feat:opus" },
];
const decided = new Set<string>();
const rules: Record<string, AcceptedRule[]> = {};

// ---------- stats ----------

const WEEK_SECS = 7 * 86400;
const mondayOf = (t: number) => {
  const days = Math.floor(t / 86400);
  return (days - ((days + 3) % 7)) * 86400;
};

const QUESTIONS: [string, string, string, string, string | null, string | null, number | null][] = [
  // project folder, item, cause, question, how, answer, wait minutes
  ["duet", "T29", "agent_question", "Should the collapsed state also survive closing the file?", null, null, null],
  ["duet", "T30", "verify_failed", "Verify failed twice: pnpm verify exits 1 in canvas.spec.ts. Try once more with Opus?", null, null, null],
  ["duet", "T25", "agent_question", "Keep the lift for frames without a position, or add one?", "answered_in_app", "Add position: relative.", 42],
  ["duet", "T26", "conflict", "The work conflicts with newer changes on main.", "edited_by_hand", "Rebased by hand.", 190],
  ["duet", "T34", "agent_question", "Sort Home by last updated: newest first or oldest first?", "answered_in_app", "Newest first.", 18],
  ["duet", "S18", "install_failed", "Install failed: ERR_PNPM_FETCH_404 on a private package.", "parked", null, 1500],
  ["duet", "T4", "verify_failed", "Verify failed (exit 1): caret.spec.ts times out.", "answered_in_app", "Retry with Opus.", 65],
  ["duet", "T27", "agent_question", "Should the line tool snap to 45 degrees by default?", "answered_in_app", "Only with Shift.", 7],
  ["duet", "T28", "guard", "Touches package.json. Merge it by hand if that is intended.", "done_by_hand", null, 320],
  ["duet", "T35", "agent_question", "Is the old autosave path still read by the migration?", "obsolete", null, 2880],
  ["duet", "T24", "crash", "The run failed twice: the agent exited with code 1.", "answered_in_app", "Try again.", 12],
  ["duet", "C23", "agent_question", "Which icon set should the marquee button use?", "removed_by_hand", null, 4300],
  ["baton", "D4", "agent_question", "Show the rating on narrow cards too?", "answered_in_app", "Yes.", 25],
  ["baton", "D6", "verify_failed", "Verify failed (exit 101): a Rust test panics in runlog.", "answered_in_app", "Fix the test.", 90],
  ["monocle", "M1", "env_blocked", "Permission denied writing to the shared cache.", "edited_by_hand", "Cleared the cache.", 240],
];

/** Believable numbers, cut to `range`; one project or all of them. */
function mockStats(dir: string | null, range: StatsRange): Stats {
  const folder = dir?.split("/").pop() ?? null;
  const weeksBack = { "7d": 2, "30d": 5, "90d": 12, all: 14 }[range];
  const scale = (folder ? { duet: 1, baton: 0.45, monocle: 0.3 }[folder] ?? 0.1 : 1.8) * ({ "7d": 0.2, "30d": 0.55, "90d": 1, all: 1.25 }[range]);
  const last = mondayOf(now());
  const rate = [6.2, 7.5, 9.1, 5.4, 4.8, 6.0, 3.9, null, 4.4, 3.1, 3.6, 2.4, 2.9, 2.2];
  const itemsPer = [4, 6, 11, 9, 13, 10, 18, 0, 12, 16, 14, 19, 17, 8];
  const needsByWeek = Array.from({ length: weeksBack }, (_, i) => {
    const k = weeksBack - 1 - i; // 0 = this week
    const items = Math.round(itemsPer[k] * (folder ? scale / 1.1 : 1.8));
    const value = items === 0 || rate[k] === null ? null : Math.round(rate[k]! * 10) / 10;
    return { weekStart: last - k * WEEK_SECS, asks: value === null ? 0 : Math.round((value * items) / 10), items, value };
  });
  const asks = needsByWeek.reduce((n, w) => n + w.asks, 0);
  const items = needsByWeek.reduce((n, w) => n + w.items, 0);
  const rows = QUESTIONS.filter(([p]) => !folder || p === folder);
  const questions = Array.from({ length: Math.min(rows.length * 2, 30) }, (_, i) => {
    const [project, item, cause, question, how, answer, mins] = rows[i % rows.length];
    return {
      project,
      item: i < rows.length ? item : `${item.slice(0, 1)}${Number(item.slice(1)) + 10 + (i % 5)}`,
      at: now() - 3600 * (2 + i * 19),
      cause,
      question,
      how: i < rows.length ? how : "answered_in_app",
      answer: i < rows.length ? answer : "Go ahead.",
      waitSecs: how === null && i < rows.length ? null : (mins ?? 30) * 60,
      runDir: i % 3 === 0 ? `/mock/Baton/runs/${project}/${item.toLowerCase()}/run-${i}` : null,
    };
  });
  const causeCount = (c: string) => questions.filter((q) => q.cause === c).length;
  const needsByCause = ["agent_question", "verify_failed", "conflict", "guard", "install_failed", "crash", "env_blocked"]
    .map((cause, i) => ({ cause, count: causeCount(cause), waitSecsMedian: causeCount(cause) ? [1800, 3600, 11400, 19200, 90000, 720, 14400][i] : null }))
    .filter((c) => c.count > 0)
    .sort((a, b) => b.count - a.count);
  const done = Math.round(items * 0.82);
  const f = (n: number) => Math.round(n * scale);
  return {
    itemsDone: done,
    itemsRun: items,
    firstTry: 0.74,
    needsPer10: items ? Math.round((asks / items) * 100) / 10 : null,
    needsPer10ByWeek: needsByWeek,
    medianItemSecs: 7800,
    costPerItem: 0.42,
    needsByCause,
    waitingNow: questions.filter((q) => q.how === null).length,
    waitSecsTotal: questions.reduce((n, q) => n + (q.waitSecs ?? 0), 0),
    questions,
    byModel: [
      { model: "sonnet", effort: "medium", runs: f(58), firstTry: 0.79, needsPer10: 3.1, avgRating: 4.2, failedRatingShare: 0.08, costUsd: f(18.4) },
      { model: "opus", effort: "high", runs: f(24), firstTry: 0.88, needsPer10: 2.2, avgRating: 4.6, failedRatingShare: 0.04, costUsd: f(41.7) },
      { model: "haiku", effort: "low", runs: f(17), firstTry: 0.52, needsPer10: 7.4, avgRating: 3.1, failedRatingShare: 0.31, costUsd: f(1.9) },
    ],
    phases: [
      { phase: "agent", ms: f(31_000_000) },
      { phase: "verify", ms: f(7_400_000) },
      { phase: "install", ms: f(3_100_000) },
      { phase: "rebase", ms: f(900_000) },
      { phase: "push", ms: f(420_000) },
      { phase: "bookkeeping", ms: f(190_000) },
    ],
  };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Args = Record<string, any>;

const commands: Record<string, (a: Args) => unknown> = {
  projects_root: () => ROOT,
  list_projects: () => {
    if (scene === "error") throw `${ROOT}: No such file or directory (os error 2)`;
    return scene === "empty" ? [] : projects;
  },
  pick_folder: () => `${ROOT}/record-player`,
  add_project: ({ path }) => {
    const back = hidden.find((p) => p.path === path);
    if (!back) throw "No backlog.md in that folder";
    hidden = hidden.filter((p) => p !== back);
    projects = [...projects, back].sort((a, b) => a.name.localeCompare(b.name));
    boards[path] ??= { backlog: EMPTY_BACKLOG, changelog: null, branch: "main" };
  },
  remove_project: ({ path }) => {
    const p = projects.find((x) => x.path === path);
    if (!p) return;
    projects = projects.filter((x) => x !== p);
    hidden = [...hidden, p];
  },
  restore_project: ({ path }) => commands.add_project({ path }),
  hidden_projects: () => hidden.map((p) => ({ name: p.name, path: p.path })),
  rebuild_history: async () => {
    await new Promise((r) => setTimeout(r, 600));
    return { runs: 33, asks: 20, resolved: 19 };
  },
  read_board: ({ dir }) => ({ build: null, ...(boards[dir] ?? { backlog: null, changelog: null, branch: null }) }),
  write_backlog: ({ dir, expected, content, message }) => {
    const b = boards[dir];
    if (!b || b.backlog !== expected) throw "conflict: backlog.md changed";
    b.backlog = content;
    const p = projects.find((x) => x.path === dir);
    if (p) p.backlogChanged = now();
    return { message, pushed: true, pushError: null };
  },
  board_action: async ({ dir, action }) => {
    await wait(300);
    const b = boards[dir];
    if (!b?.backlog) throw "no backlog";
    const a = action as { kind: string; id: string; milestone?: string; reason?: string; itemType?: string; title?: string; body?: string; doneWhen?: string };
    const card = parseBacklog(b.backlog).cards.find((c) => c.id === a.id);
    let message = `Backlog: ${a.kind} ${a.id}`;
    if (a.kind === "add") {
      b.backlog = addToInbox(b.backlog, b.changelog, { type: a.itemType!, title: a.title!, body: a.body!, doneWhen: a.doneWhen! });
      message = "Backlog: add";
    } else if (!card) throw `${a.id} is not on the board`;
    else if (a.kind === "open") b.backlog = moveCard(b.backlog, card, { column: "open", group: null });
    else if (a.kind === "openIn") {
      const group = parseBacklog(b.backlog).sections.flatMap((s) => s.groups).find((g) => g.title.split(" ")[0] === a.milestone);
      b.backlog = moveCard(b.backlog, card, { column: "open", group: group?.title ?? null });
      message = `Backlog: open ${a.id} in ${a.milestone}`;
    } else if (a.kind === "park") b.backlog = moveCard(b.backlog, card, { column: "parked" });
    else if (a.kind === "drop") {
      b.backlog = deleteCard(b.backlog, card);
      b.changelog = (b.changelog ?? "# Changelog\n\n## Unreleased\n").replace(/(## Unreleased\n)/, `$1- **${a.id}** dropped: ${a.reason}.\n`);
    }
    const p = projects.find((x) => x.path === dir);
    if (p) p.backlogChanged = now();
    await emit("board-changed", dir);
    return { message, pushed: true, pushError: null };
  },
  watch_project: () => undefined,
  runner_snapshot: ({ projects: paths }) => ({ projects: (paths as string[]).map(stateOf), usage, config }),
  runner_start: ({ dir }) => start(dir),
  runner_pause: ({ dir }) => {
    const s = stateOf(dir);
    s.mode = s.running.length ? "pausing" : "stopped";
    changed();
  },
  runner_stop: ({ dir }) => {
    const s = stateOf(dir);
    s.mode = "stopped" as Mode;
    setRunning(s, []);
    clearInterval(timers[dir]);
    delete timers[dir];
    changed();
  },
  runner_answer: async ({ id }) => {
    await wait(400);
    return { message: `Backlog: answer ${id}`, pushed: true, pushError: null };
  },
  runner_set_config: ({ config: c }) => {
    config = c;
    changed();
  },
  runner_set_max_items: ({ dir, maxItems }) => {
    stateOf(dir).maxItems = Math.min(3, Math.max(1, maxItems));
    changed();
  },
  runner_refresh_usage: async () => {
    await wait(900);
    usage = { ...usage, asOf: now() };
    changed();
  },
  open_path: ({ path }) => console.info("open", path),
  reveal_path: ({ path }) => console.info("reveal", path),
  suggest_models: async ({ prompt }) => {
    await wait(1200);
    const ids = [...String(prompt).matchAll(/^- ([A-Z]+[0-9]+):/gm)].map((m) => m[1]);
    return JSON.stringify({ items: ids.map((id, i) => ({ id, model: ["haiku", "sonnet", "opus"][i % 3], effort: ["low", "medium", "high"][i % 3] })) });
  },
  card_models: ({ dir }) => models[dir] ?? {},
  set_card_model: ({ dir, id, model, effort }) => {
    const m = (models[dir] ??= {});
    if (!model && !effort) delete m[id];
    else m[id] = { ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
    changed();
  },
  set_card_models: ({ dir, changes }) => {
    for (const c of changes as { id: string; model: string; effort: string }[]) commands.set_card_model({ dir, ...c });
  },
  card_created: ({ dir }) => created[dir] ?? {},
  record_created: ({ dir, entries }) => {
    created[dir] = { ...entries, ...(created[dir] ?? {}) };
  },
  get_ratings: ({ dir }) => ratings[dir] ?? {},
  set_rating: ({ dir, key, rating }) => {
    const all = (ratings[dir] ??= {});
    const input = rating as RatingInput | null;
    const next = input && mergeRating(undefined, input);
    if (next) all[key] = { ...next, at: now() };
    else delete all[key];
    changed();
  },
  // The newest Done item with an ID, with the next one as the earlier item it "fixes", until rated or skipped.
  pending_rating: ({ dir }): PendingRating | null => {
    const [first, second] = parseChangelog(boards[dir]?.changelog ?? "").filter((e) => e.id);
    if (!first?.id) return null;
    const mine = (ratings[dir] ?? {})[first.id];
    const old = second?.id;
    const fixes = old && (ratings[dir]?.[old]?.score ?? 0) >= 3 && !mine?.fixOffered?.includes(old) ? [old] : [];
    return !mine || fixes.length ? { item: first.id, fixes } : null;
  },
  model_proposals: ({ dir }) => {
    const folder = (dir as string | null)?.split("/").pop();
    return PROPOSALS.filter((p) => !decided.has(`${p.project}/${p.key}`) && (!folder || p.project === folder));
  },
  decide_proposal: ({ proposal, accept }) => {
    const p = proposal as Proposal;
    decided.add(`${p.project}/${p.key}`);
    if (accept) (rules[p.project] ??= []).push({ itemType: p.itemType, from: p.from, to: p.to, runs: p.runs, failed: p.failed, at: now() });
    changed();
  },
  model_rules: ({ dir }) => rules[(dir as string).split("/").pop() ?? ""] ?? [],
  stats: ({ dir, range }) => mockStats(dir as string | null, range as StatsRange),
  card_updated: ({ dir }) => updated[dir] ?? {},
  record_updated: ({ dir, entries, drop }) => {
    const u = { ...(updated[dir] ?? {}), ...entries };
    for (const k of (drop as string[]) ?? []) delete u[k];
    updated[dir] = u;
  },
};

export function installMock() {
  mockWindows("main");
  mockIPC(
    (cmd, payload) => {
      const run = commands[cmd];
      if (!run) throw `mock: no command ${cmd}`;
      return run((payload ?? {}) as Args);
    },
    { shouldMockEvents: true },
  );
  if (!scene) seed();
  // For poking at states from the console.
  Object.assign(window, { batonMock: { states, usage: (u: Partial<Usage>) => ((usage = { ...usage, ...u }), changed()), changed } });
}
