import type { Project } from "./api";

export const SORTS = ["az", "updated", "open", "status"] as const;
export type SortKey = (typeof SORTS)[number];

export const SORT_LABEL: Record<SortKey, string> = {
  az: "A-Z",
  updated: "Last updated",
  open: "Open items",
  status: "Status",
};

const STATUS_ORDER = ["kickoff", "build", "iterate"];

const byName = (a: Project, b: Project) => a.name.toLowerCase().localeCompare(b.name.toLowerCase());

/** The number at the start of the header's `open:` value ("11 open" gives 11). */
const openCount = (p: Project) => Number.parseInt(p.open ?? "", 10) || 0;

const statusRank = (p: Project) => {
  const i = STATUS_ORDER.indexOf(p.phase ?? "");
  return i === -1 ? STATUS_ORDER.length : i;
};

/** A sorted copy; ties fall back to A-Z. Last updated (the latest push) and open sort high to low. */
export function sortProjects(projects: Project[], key: SortKey): Project[] {
  const cmp: Record<SortKey, (a: Project, b: Project) => number> = {
    az: () => 0,
    updated: (a, b) => (b.pushed ?? 0) - (a.pushed ?? 0),
    open: (a, b) => openCount(b) - openCount(a),
    status: (a, b) => statusRank(a) - statusRank(b),
  };
  return [...projects].sort((a, b) => cmp[key](a, b) || byName(a, b));
}
