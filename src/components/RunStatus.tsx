import { CircleAlert, Hourglass, MessageCircleQuestion, Pause, RotateCcw } from "lucide-react";
import { cn } from "@amit-kap/glaze/lib/utils";
import type { ProjectState } from "../lib/api";
import { clock, elapsed } from "../lib/time";
import type { ProjectStats } from "../lib/useProjectStats";
import { LiveGlyph } from "./ui/LiveGlyph";

export const PHASE_LABEL: Record<string, string> = {
  start: "Starting",
  sync: "Pulling main",
  worktree: "Preparing worktree",
  install: "Installing",
  agent: "Agent working",
  commit: "Committing",
  rebase: "Rebasing",
  bookkeeping: "Updating backlog",
  verify: "Verifying",
  publish: "Merging",
  push: "Pushing",
};

export interface Status {
  /** The state's hue; none for states that are only information. */
  hue?: "wip" | "needs" | "error";
  icon: React.ReactNode;
  /** A few words, for a list row. */
  short: string;
  /** The whole sentence, for the status bar and tooltips. */
  long: string;
  /** Work is happening now. */
  live?: boolean;
  /** How the last run ended, not a state: the status bar shows it, a list row does not. */
  note?: boolean;
}

/**
 * What a project is doing, in words: one definition for the sidebar and the status bar.
 * Null when it is idle. `stats` adds the questions waiting, which the runner's own state does not know.
 * `short` goes under a group heading (Running, Needs you), so it gives the detail and never repeats the heading.
 */
export function runStatus(state: ProjectState | undefined, stats?: ProjectStats): Status | null {
  const mode = state?.mode ?? "stopped";
  const running = state?.running ?? [];
  const first = running[0];
  const icon = (I: typeof Pause) => <I size={12} aria-hidden className="shrink-0" />;

  if (mode === "running") {
    if (running.length > 1) {
      const ids = running.map((r) => r.itemId).join(", ");
      return { hue: "wip", icon: <LiveGlyph />, short: ids, long: `${ids} running`, live: true };
    }
    if (first) {
      const step = PHASE_LABEL[first.phase] ?? first.phase;
      return { hue: "wip", icon: <LiveGlyph />, short: `${first.itemId} · ${step}`, long: `${first.itemId} · ${step} · ${elapsed(first.startedAt)}`, live: true };
    }
    return { hue: "wip", icon: <LiveGlyph />, short: "Running", long: "Running", live: true };
  }
  if (mode === "pausing") {
    const after = running.map((r) => r.itemId).join(", ");
    return { icon: icon(Pause), short: "Pausing", long: after ? `Pausing after ${after}` : "Pausing" };
  }
  if (mode === "waitingLimit") {
    const until = state?.waitUntil ? clock(state.waitUntil) : null;
    return {
      hue: "needs",
      icon: icon(Hourglass),
      short: "Holding",
      long: `${state?.message ?? "Holding for the usage limit"}${until ? ` · resumes ${until}` : ""}`,
    };
  }
  if (mode === "waitingSlot") return { icon: icon(Hourglass), short: "Waiting for a slot", long: "Waiting for another project to finish" };
  if (mode === "blocked") return { hue: "error", icon: icon(CircleAlert), short: "Blocked", long: state?.message ?? "Blocked" };
  const needs = stats?.needs ?? 0;
  if (needs > 0) {
    return {
      hue: "needs",
      icon: icon(MessageCircleQuestion),
      short: needs === 1 ? "1 question" : `${needs} questions`,
      long: needs === 1 ? "1 item waits for your answer" : `${needs} items wait for your answer`,
    };
  }
  if (state?.resumeOffer) return { icon: icon(RotateCcw), short: "Was running", long: "Was running when Baton quit" };
  return state?.message ? { icon: null, short: state.message, long: state.message, note: true } : null;
}

/** A state label: icon and words, in the state's hue. */
export function StatusLabel({ status, long, className }: { status: Status; long?: boolean; className?: string }) {
  const text = long ? status.long : status.short;
  return (
    <span data-status={status.hue} title={status.long} className={cn("flex min-w-0 items-center gap-1 text-xs", status.hue ? "text-status" : "text-muted-foreground", className)}>
      {status.icon}
      <span className={cn("truncate", status.live && "live-text")}>{text}</span>
    </span>
  );
}
