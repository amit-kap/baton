import { CircleAlert, Hourglass, MessageCircleQuestion, Pause, RotateCcw } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@amit-kap/glaze/components/tooltip";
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
  /** The state in words: the status bar's message and a list row's tooltip. */
  text: string;
  /** Work is happening now. */
  live?: boolean;
  /** How the last run ended, not a state: the status bar shows it, a list row does not. */
  note?: boolean;
  /** The last run's report, in plain text, when the message is about how a run ended. */
  report?: string;
}

/**
 * What a project is doing: one definition for the sidebar and the status bar.
 * Null when it is idle. `stats` adds the questions waiting, which the runner's own state does not know.
 */
export function runStatus(state: ProjectState | undefined, stats?: ProjectStats): Status | null {
  const mode = state?.mode ?? "stopped";
  const running = state?.running ?? [];
  const first = running[0];
  const icon = (I: typeof Pause) => <I size={14} aria-hidden className="shrink-0" />;

  if (mode === "running") {
    if (running.length > 1) return { hue: "wip", icon: <LiveGlyph />, text: `${running.map((r) => r.itemId).join(", ")} running`, live: true };
    if (first) return { hue: "wip", icon: <LiveGlyph />, text: `${first.itemId} · ${PHASE_LABEL[first.phase] ?? first.phase} · ${elapsed(first.startedAt)}`, live: true };
    return { hue: "wip", icon: <LiveGlyph />, text: "Running", live: true };
  }
  if (mode === "pausing") {
    const after = running.map((r) => r.itemId).join(", ");
    return { icon: icon(Pause), text: after ? `Pausing after ${after}` : "Pausing" };
  }
  if (mode === "waitingLimit") {
    const until = state?.waitUntil ? clock(state.waitUntil) : null;
    return { hue: "needs", icon: icon(Hourglass), text: `${state?.message ?? "Holding for the usage limit"}${until ? ` · resumes ${until}` : ""}` };
  }
  if (mode === "waitingSlot") return { icon: icon(Hourglass), text: "Waiting for another project to finish" };
  if (mode === "blocked") return { hue: "error", icon: icon(CircleAlert), text: state?.message ?? "Blocked" };
  const needs = stats?.needs ?? 0;
  if (needs > 0) return { hue: "needs", icon: icon(MessageCircleQuestion), text: needs === 1 ? "1 item waits for your answer" : `${needs} items wait for your answer` };
  if (state?.resumeOffer) return { icon: icon(RotateCcw), text: "Was running when Baton quit" };
  return state?.message ? { icon: null, text: state.message, note: true, report: state.report ?? undefined } : null;
}

/** A state as icon and words, in the state's hue: the status bar's message. */
export function StatusLabel({ status, className }: { status: Status; className?: string }) {
  return (
    <span data-status={status.hue} title={status.text} className={cn("flex min-w-0 items-center gap-1 text-xs [&>svg]:size-3", status.hue ? "text-status" : "text-muted-foreground", className)}>
      {status.icon}
      <span className={cn("truncate", status.live && "live-text")}>{status.text}</span>
    </span>
  );
}

/** A state as its icon alone, beside a name in a list; the words are in the tooltip. */
export function StatusIcon({ status }: { status: Status }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={<span />}
        role="img"
        aria-label={status.text}
        data-status={status.hue}
        className={cn("flex shrink-0 items-center", status.hue ? "text-status" : "text-muted-foreground")}
      >
        {status.icon}
      </TooltipTrigger>
      <TooltipContent side="right">{status.text}</TooltipContent>
    </Tooltip>
  );
}
