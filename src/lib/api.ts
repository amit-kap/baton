import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { CardSettings } from "./backlog";

export interface Project {
  name: string;
  folder: string;
  path: string;
  kind: string | null;
  phase: string | null;
  version: string | null;
  next: string | null;
  open: string | null;
  updated: string | null;
  /** When `origin/main` last moved (a push), unix seconds. */
  pushed: number | null;
}

export interface BoardFiles {
  backlog: string | null;
  changelog: string | null;
  branch: string | null;
}

export const projectsRoot = () => invoke<string>("projects_root");
export const listProjects = (root: string) => invoke<Project[]>("list_projects", { root });
export const readBoard = (dir: string) => invoke<BoardFiles>("read_board", { dir });
/** Fails with "conflict: …" if backlog.md no longer holds `expected`. */
export const writeBacklog = (dir: string, expected: string, content: string) =>
  invoke<void>("write_backlog", { dir, expected, content });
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
  current: Current | null;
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
export const runnerAnswer = (dir: string, id: string, answer: string) => invoke<void>("runner_answer", { dir, id, answer });
export const runnerSetConfig = (config: Config) => invoke<void>("runner_set_config", { config });
export const runnerRefreshUsage = () => invoke<void>("runner_refresh_usage");
export const openPath = (path: string) => invoke<void>("open_path", { path });
export const onRunnerChanged = (fn: () => void): Promise<UnlistenFn> => listen("runner-changed", () => fn());

/** One tool-less model call: the answer as a JSON string. */
export const triage = (dir: string, prompt: string) => invoke<string>("triage", { dir, prompt });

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
