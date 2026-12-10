/** The Stats view's data shape (computed in Rust, `stats.rs`) and the small helpers that print it. No maths on the data lives here. */

export type StatsRange = "7d" | "30d" | "90d" | "all";

export const RANGES: { value: StatsRange; label: string }[] = [
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
  { value: "90d", label: "90 days" },
  { value: "all", label: "All" },
];

export interface WeekPoint {
  /** Monday 00:00 UTC, unix seconds. */
  weekStart: number;
  asks: number;
  items: number;
  value: number | null;
}

export interface CauseRow {
  cause: string;
  count: number;
  waitSecsMedian: number | null;
}

export interface QuestionRow {
  project: string;
  item: string;
  at: number;
  cause: string;
  question: string;
  how: string | null;
  answer: string | null;
  waitSecs: number | null;
  runDir: string | null;
}

export interface ModelRow {
  model: string;
  effort: string;
  runs: number;
  firstTry: number | null;
  needsPer10: number | null;
  avgRating: number | null;
  failedRatingShare: number | null;
  costUsd: number | null;
}

export interface PhaseRow {
  phase: string;
  ms: number;
}

export interface Stats {
  itemsDone: number;
  itemsRun: number;
  firstTry: number | null;
  needsPer10: number | null;
  needsPer10ByWeek: WeekPoint[];
  medianItemSecs: number | null;
  costPerItem: number | null;
  needsByCause: CauseRow[];
  waitingNow: number;
  waitSecsTotal: number;
  questions: QuestionRow[];
  byModel: ModelRow[];
  phases: PhaseRow[];
}

/** Shown for a value that is not known. */
export const DASH = "–";

const orDash = <T,>(v: T | null | undefined, f: (v: T) => string) => (v === null || v === undefined ? DASH : f(v));

/** 0.667 -> "67%". */
export const fmtPct = (share: number | null | undefined) => orDash(share, (s) => `${Math.round(s * 100)}%`);

/** One decimal: 4.25 -> "4.3". */
export const fmtRate = (n: number | null | undefined) => orDash(n, (v) => v.toFixed(1));

/** 0.4 -> "$0.40". */
export const fmtCost = (usd: number | null | undefined) => orDash(usd, (v) => `$${v.toFixed(2)}`);

/** Seconds as "45 s", "12 min", "2 h 10 min", "1 d 3 h". */
export function fmtDuration(secs: number | null | undefined): string {
  if (secs === null || secs === undefined) return DASH;
  const s = Math.max(0, Math.round(secs));
  if (s < 1) return "<1 s";
  if (s < 60) return `${s} s`;
  const min = Math.floor(s / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return min % 60 ? `${h} h ${min % 60} min` : `${h} h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d} d ${h % 24} h` : `${d} d`;
}

/** "7 Dec": the Monday a week starts on (UTC, as the week is cut in UTC). */
export const weekLabel = (weekStart: number) => new Date(weekStart * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

const CAUSES: Record<string, string> = {
  agent_question: "Agent question",
  verify_failed: "Verify failed",
  install_failed: "Install failed",
  guard: "Guard",
  conflict: "Conflict",
  crash: "Crash",
  no_change: "No change",
  main_moved: "Main moved",
  env_blocked: "Environment blocked",
};

const HOWS: Record<string, string> = {
  answered_in_app: "answered in Baton",
  answered_by_hand: "answered by hand",
  edited_by_hand: "edited by hand",
  parked: "parked",
  done_by_hand: "done by hand",
  obsolete: "dropped",
  removed_by_hand: "removed",
};

const underscored = (s: string) => s.replace(/_/g, " ");
const capitalise = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

export const causeLabel = (cause: string) => CAUSES[cause] ?? capitalise(underscored(cause));
export const howLabel = (how: string) => HOWS[how] ?? underscored(how);
export const phaseLabel = (phase: string) => capitalise(underscored(phase));
export { capitalise };

/** Each value as a share of the largest, 0..1; all zero when there is nothing to compare. */
export function shares(values: number[]): number[] {
  const max = Math.max(0, ...values);
  return values.map((v) => (max > 0 ? v / max : 0));
}

/** Each value as a share of the total, 0..1. */
export function shareOfTotal(values: number[]): number[] {
  const sum = values.reduce((a, b) => a + b, 0);
  return values.map((v) => (sum > 0 ? v / sum : 0));
}
