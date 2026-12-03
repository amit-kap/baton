import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export interface Project {
  name: string;
  folder: string;
  path: string;
  kind: string | null;
  phase: string | null;
  version: string | null;
  next: string | null;
  open: string | null;
}

export interface BoardFiles {
  backlog: string | null;
  changelog: string | null;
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
