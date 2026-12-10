import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { CardSettings } from "./backlog";
import type { PendingRating, RatingInput, Ratings } from "./ratings";
import type { AcceptedRule, Proposal } from "./proposals";
import type { Stats, StatsRange } from "./stats";

export interface Project {
  name: string;
  folder: string;
  path: string;
  version: string | null;
  /** The GitHub repo from the concept.md header. */
  repo: string | null;
  /** Commits on main, read live; null when not a git folder. */
  build: number | null;
  /** When `origin/main` last moved (a push), unix seconds. */
  pushed: number | null;
  /** The checked-out branch; null when detached or not a git folder. */
  branch: string | null;
  /** When backlog.md last changed on disk, unix seconds; null without a backlog.md. */
  backlogChanged: number | null;
  /** Added by hand, not found as a project under the Develop folder. */
  added: boolean;
}

/** A project hidden from Baton's list; its files are untouched. */
export interface HiddenProject {
  name: string;
  path: string;
}

export interface BoardFiles {
  backlog: string | null;
  changelog: string | null;
  branch: string | null;
  /** Commits on main: the live build number. */
  build: number | null;
}

export const projectsRoot = () => invoke<string>("projects_root");
export const listProjects = (root: string) => invoke<Project[]>("list_projects", { root });
/** Opens the system folder picker; null when cancelled. */
export const pickFolder = () => invoke<string | null>("pick_folder");
/** Lists a folder that holds a backlog.md as a project. Fails with a readable message otherwise. */
export const addProject = (path: string) => invoke<void>("add_project", { path });
/** Hides a project from the list (or forgets one added by hand). Never touches its files. */
export const removeProject = (path: string) => invoke<void>("remove_project", { path });
export const restoreProject = (path: string) => invoke<void>("restore_project", { path });
export const hiddenProjects = () => invoke<HiddenProject[]>("hidden_projects");
export const readBoard = (dir: string) => invoke<BoardFiles>("read_board", { dir });
/** One backlog change that is on `main`; `pushed` is false when GitHub does not have it yet. */
export interface Landed {
  message: string;
  pushed: boolean;
  pushError: string | null;
}

/** The Inbox actions: each is one `Backlog: <action> T12` commit on `main`, pushed at once. */
export type BoardAction =
  | { kind: "add"; itemType: string; title: string; body: string; doneWhen: string }
  | { kind: "open"; id: string }
  | { kind: "openIn"; id: string; milestone: string }
  | { kind: "park"; id: string }
  | { kind: "drop"; id: string; reason: string }
  | { kind: "answer"; id: string; answer: string };

/** Commits one backlog action. Fails with the check's own words when the layout refuses it. */
export const boardAction = (dir: string, action: BoardAction) => invoke<Landed>("board_action", { dir, action });
/** Saves an edit of an item's own text as the commit `message` (`Backlog: edit T12`). Fails with "conflict: …" if backlog.md no longer holds `expected`. */
export const writeBacklog = (dir: string, expected: string, content: string, message: string) =>
  invoke<Landed>("write_backlog", { dir, expected, content, message });
export const watchProject = (dir: string) => invoke<void>("watch_project", { dir });
export const onBoardChanged = (fn: (dir: string) => void): Promise<UnlistenFn> =>
  listen<string>("board-changed", (e) => fn(e.payload));

// ---------- runner ----------

export type Mode = "stopped" | "running" | "pausing" | "waitingLimit" | "waitingSlot" | "blocked";

export interface Current {
  itemId: string;
  phase: string;
  detail: string;
  attempt: number;
  startedAt: number;
}

export interface ProjectState {
  path: string;
  mode: Mode;
  /** The first running item; kept for callers that show one. */
  current: Current | null;
  /** Every item being worked on now, oldest first. */
  running: Current[];
  /** How many items this project may work on at once (1 to 3). */
  maxItems: number;
  blockedItem: string | null;
  message: string | null;
  resumeOffer: boolean;
  waitUntil: number | null;
}

export interface Window {
  pct: number | null;
  resetsAt: number | null;
}

export interface Usage {
  fiveHour: Window;
  sevenDay: Window;
  asOf: number | null;
  source: string | null;
  warningUntil: number | null;
}

export interface Config {
  schemaVersion: number;
  maxParallel: number;
  fiveHourHold: number;
  weeklyHold: number;
  agentCmd: string;
}

export interface Snapshot {
  projects: ProjectState[];
  usage: Usage;
  config: Config;
}

export const runnerSnapshot = (projects: string[]) => invoke<Snapshot>("runner_snapshot", { projects });
export const runnerStart = (dir: string) => invoke<void>("runner_start", { dir });
export const runnerPause = (dir: string) => invoke<void>("runner_pause", { dir });
export const runnerStop = (dir: string) => invoke<void>("runner_stop", { dir });
export const runnerAnswer = (dir: string, id: string, answer: string) => invoke<Landed>("runner_answer", { dir, id, answer });
export const runnerSetConfig = (config: Config) => invoke<void>("runner_set_config", { config });
export const runnerSetMaxItems = (dir: string, maxItems: number) => invoke<void>("runner_set_max_items", { dir, maxItems });
export const runnerRefreshUsage = () => invoke<void>("runner_refresh_usage");
export const openPath = (path: string) => invoke<void>("open_path", { path });
/** Shows a file or folder selected in Finder. */
export const revealPath = (path: string) => invoke<void>("reveal_path", { path });
export const onRunnerChanged = (fn: () => void): Promise<UnlistenFn> => listen("runner-changed", () => fn());

/** One tool-less model call proposing a model and effort per card: the answer as a JSON string. */
export const suggestModels = (dir: string, prompt: string) => invoke<string>("suggest_models", { dir, prompt });

export interface ModelChange {
  id: string;
  /** Both null removes the card's setting. */
  model: string | null;
  effort: string | null;
}

/** Stored model and effort by card ID, from Baton's own data. */
export const cardModels = (dir: string) => invoke<CardSettings>("card_models", { dir });
export const setCardModel = (dir: string, id: string, model: string | null, effort: string | null) =>
  invoke<void>("set_card_model", { dir, id, model, effort });
export const setCardModels = (dir: string, changes: ModelChange[]) => invoke<void>("set_card_models", { dir, changes });

// ---------- created times ----------

/** Unix seconds by card key (`C31` or `note:<text>`). */
export const cardCreated = (dir: string) => invoke<Record<string, number>>("card_created", { dir });
/** The first time recorded for a key wins. */
export const recordCreated = (dir: string, entries: Record<string, number>) =>
  invoke<void>("record_created", { dir, entries });

// ---------- updated times ----------

/** What a card looked like when it last changed, and when (unix seconds). */
export interface Stamp {
  sig: string;
  at: number;
}

/** Stamps by card key (`C31` or `note:<text>`). */
export const cardUpdated = (dir: string) => invoke<Record<string, Stamp>>("card_updated", { dir });
/** The newest stamp for a key wins; `drop` forgets keys that left the board. */
export const recordUpdated = (dir: string, entries: Record<string, Stamp>, drop: string[] = []) =>
  invoke<void>("record_updated", { dir, entries, drop });

/** How many lines rebuilding the history added. */
export interface HistorySummary {
  runs: number;
  asks: number;
  resolved: number;
}
export const rebuildHistory = () => invoke<HistorySummary>("rebuild_history");

// ---------- ratings ----------

/** Ratings of Done items by rating key. */
export const getRatings = (dir: string) => invoke<Ratings>("get_ratings", { dir });
/** `null` removes the rating. */
export const setRatingApi = (dir: string, key: string, rating: RatingInput | null) => invoke<void>("set_rating", { dir, key, rating });
/** The finished run to ask about next, if any. */
export const pendingRating = (dir: string) => invoke<PendingRating | null>("pending_rating", { dir });

// ---------- stats ----------

/** The numbers behind the Stats view: one project's (`dir`) or all projects' (`null`) over a range. */
export const stats = (dir: string | null, range: StatsRange) => invoke<Stats>("stats", { dir, range });

// ---------- model proposals ----------

/** Model proposals from the run log: one project's (`dir`) or all projects' (`null`). */
export const modelProposals = (dir: string | null) => invoke<Proposal[]>("model_proposals", { dir });
/** Accept or reject a proposal (it carries its own project). */
export const decideProposal = (proposal: Proposal, accept: boolean) => invoke<void>("decide_proposal", { proposal, accept });
/** The proposals Amit accepted for a project. */
export const modelRules = (dir: string) => invoke<AcceptedRule[]>("model_rules", { dir });
