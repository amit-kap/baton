import { CircleAlert, Hourglass, Pause, Play, RotateCcw, Square } from "lucide-react";
import { Button } from "@amit-kap/glaze/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@amit-kap/glaze/components/tooltip";
import { runnerPause, runnerStart, runnerStop, type ProjectState } from "../lib/api";
import { errorToast } from "../lib/notify";
import { clock } from "../lib/time";
import { LiveGlyph } from "./ui/LiveGlyph";

export const MODE_LABEL: Record<ProjectState["mode"], string> = {
  stopped: "Paused",
  running: "Running",
  pausing: "Pausing",
  waitingLimit: "Holding",
  waitingSlot: "Waiting",
  blocked: "Blocked",
};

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

/** One line on what the runner is doing, with the picture that goes with it. */
function status(state: ProjectState | undefined): { hue?: "wip" | "needs" | "error"; icon?: React.ReactNode; text: string; live?: boolean } | null {
  const mode = state?.mode ?? "stopped";
  const running = state?.running ?? [];
  if (mode === "pausing") return { icon: <Pause size={12} aria-hidden />, text: running.length ? `Pausing after ${running.map((r) => r.itemId).join(", ")}` : "Pausing" };
  if (mode === "running") {
    const text = running.length > 1 ? `${running.length} items running` : running[0] ? `${running[0].itemId} · ${PHASE_LABEL[running[0].phase] ?? running[0].phase}` : "Running";
    return { hue: "wip", icon: <LiveGlyph />, text, live: true };
  }
  if (mode === "waitingLimit") {
    return { hue: "needs", icon: <Hourglass size={12} aria-hidden />, text: `${state?.message ?? "Holding"}${state?.waitUntil ? ` · resumes ${clock(state.waitUntil)}` : ""}` };
  }
  if (mode === "waitingSlot") return { icon: <Hourglass size={12} aria-hidden />, text: "Waiting for another project to finish" };
  if (mode === "blocked") return { hue: "error", icon: <CircleAlert size={12} aria-hidden />, text: state?.message ?? "Blocked" };
  if (state?.resumeOffer) return { icon: <RotateCcw size={12} aria-hidden />, text: "Was running when Baton quit" };
  return state?.message ? { text: state.message } : null;
}

/** Start, Pause and Stop now, and one line on what the runner is doing. */
export function RunControls({ dir, state }: { dir: string; state: ProjectState | undefined }) {
  const mode = state?.mode ?? "stopped";
  const active = mode !== "stopped" && mode !== "blocked";
  const call = (f: () => Promise<unknown>, failed: string) => f().catch((e) => errorToast(failed, e));
  const line = status(state);

  return (
    <div className="flex min-w-0 items-center gap-2">
      {line && (
        <span data-status={line.hue} title={line.text} className={`flex min-w-0 items-center gap-2 text-xs ${line.hue ? "text-status" : "text-muted-foreground"}`}>
          <span className="shrink-0">{line.icon}</span>
          <span className={`truncate @max-4xl:hidden ${line.live ? "live-text" : ""}`}>{line.text}</span>
        </span>
      )}
      {active ? (
        <>
          {(state?.running.length ?? 0) > 0 && (
            <Tooltip>
              <TooltipTrigger render={<Button size="icon-sm" variant="ghost" aria-label="Stop now" onClick={() => call(() => runnerStop(dir), "Could not stop")} />}>
                <Square />
              </TooltipTrigger>
              <TooltipContent>Stop now</TooltipContent>
            </Tooltip>
          )}
          <Button size="sm" variant="outline" onClick={() => call(() => runnerPause(dir), "Could not pause")} disabled={mode === "pausing"}>
            <Pause />
            Pause
          </Button>
        </>
      ) : (
        <Button size="sm" onClick={() => call(() => runnerStart(dir), "Could not start")}>
          <Play />
          {state?.resumeOffer || mode === "blocked" ? "Resume" : "Start"}
        </Button>
      )}
    </div>
  );
}
