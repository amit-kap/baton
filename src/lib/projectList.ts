import type { Project, ProjectState } from "./api";
import type { ProjectStats } from "./useProjectStats";

export const SORTS = ["az", "updated", "open"] as const;
export type SortKey = (typeof SORTS)[number];

export const SORT_LABEL: Record<SortKey, string> = {
  az: "A–Z",
  updated: "Last updated",
  open: "Open items",
};

export const GROUPS = ["running", "needs", "idle"] as const;
export type GroupKey = (typeof GROUPS)[number];

export const GROUP_LABEL: Record<GroupKey, string> = {
  running: "Running",
  needs: "Needs you",
  idle: "Idle",
};

const NO_STATS: ProjectStats = { inbox: 0, open: 0, wip: 0, needs: 0 };

/** Running when the runner is active; needs you when blocked, resumable or a card waits for an answer. */
export function groupOf(_project: Project, state: ProjectState | undefined, stats: ProjectStats | undefined): GroupKey {
  const mode = state?.mode;
  if (mode === "running" || mode === "pausing" || mode === "waitingLimit" || mode === "waitingSlot") return "running";
  if (mode === "blocked" || state?.resumeOffer || (stats?.needs ?? 0) > 0) return "needs";
  return "idle";
}

/** Case-insensitive substring on name, folder and branch; an empty query matches all. */
export function matches(project: Project, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [project.name, project.folder, project.branch ?? ""].some((s) => s.toLowerCase().includes(q));
}

const byName = (a: Project, b: Project) => a.name.toLowerCase().localeCompare(b.name.toLowerCase());

export interface ListOptions {
  query: string;
  sort: SortKey;
  show: readonly GroupKey[];
}

export interface Arranged {
  group: GroupKey;
  projects: Project[];
}

/** Filtered, sorted and grouped in GROUPS order; hidden and empty groups are left out. */
export function arrange(
  projects: Project[],
  { query, sort, show }: ListOptions,
  states: Record<string, ProjectState>,
  stats: Record<string, ProjectStats>,
): Arranged[] {
  const cmp: Record<SortKey, (a: Project, b: Project) => number> = {
    az: () => 0,
    updated: (a, b) => {
      if (a.backlogChanged === b.backlogChanged) return 0;
      if (a.backlogChanged === null) return 1;
      if (b.backlogChanged === null) return -1;
      return b.backlogChanged - a.backlogChanged;
    },
    open: (a, b) => (stats[b.path] ?? NO_STATS).open - (stats[a.path] ?? NO_STATS).open,
  };
  const sorted = projects.filter((p) => matches(p, query)).sort((a, b) => cmp[sort](a, b) || byName(a, b));
  return GROUPS.filter((g) => show.includes(g))
    .map((group) => ({ group, projects: sorted.filter((p) => groupOf(p, states[p.path], stats[p.path]) === group) }))
    .filter((g) => g.projects.length > 0);
}
