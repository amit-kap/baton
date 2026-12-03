import type { Mode, Project } from "./api";

export const SORTS = ["az", "updated", "open", "status"] as const;
export type SortKey = (typeof SORTS)[number];

export const SORT_LABEL: Record<SortKey, string> = {
  az: "A-Z",
  updated: "Last updated",
  open: "Open items",
  status: "Status",
};


const byName = (a: Project, b: Project) => a.name.toLowerCase().localeCompare(b.name.toLowerCase());

/** The number at the start of the header's `open:` value ("11 open" gives 11). */
const openCount = (p: Project) => Number.parseInt(p.open ?? "", 10) || 0;

/** Baton's status: active (running or about to) first, then blocked, then paused. */
const MODE_RANK: Record<Mode, number> = { running: 0, pausing: 0, waitingLimit: 0, waitingSlot: 0, blocked: 1, stopped: 2 };

/** A sorted copy; ties fall back to A-Z. Last updated (the latest push) and open sort high to low. */
export function sortProjects(projects: Project[], key: SortKey, modes: Record<string, Mode | undefined> = {}): Project[] {
  const rank = (p: Project) => MODE_RANK[modes[p.path] ?? "stopped"];
  const cmp: Record<SortKey, (a: Project, b: Project) => number> = {
    az: () => 0,
    updated: (a, b) => (b.pushed ?? 0) - (a.pushed ?? 0),
    open: (a, b) => openCount(b) - openCount(a),
    status: (a, b) => rank(a) - rank(b),
  };
  return [...projects].sort((a, b) => cmp[key](a, b) || byName(a, b));
}
