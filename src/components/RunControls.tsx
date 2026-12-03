import { Pause, Play, Square } from "lucide-react";
import { Button } from "@amit-kap/glaze/components/button";
import { toast } from "@amit-kap/glaze/components/toast";
import { runnerPause, runnerStart, runnerStop, type ProjectState } from "../lib/api";

export const MODE_LABEL: Record<ProjectState["mode"], string> = {
  stopped: "Paused",
  running: "Running",
  pausing: "Pausing",
  waitingLimit: "Holding",
  waitingSlot: "Waiting",
  blocked: "Blocked",
};

const PHASE_LABEL: Record<string, string> = {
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

const time = (unix: number) => new Date(unix * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** Start / Pause / Stop now, and one line on what the runner is doing. */
export function RunControls({ dir, state }: { dir: string; state: ProjectState | undefined }) {
  const mode = state?.mode ?? "stopped";
  const active = mode !== "stopped" && mode !== "blocked";
  const call = (f: () => Promise<unknown>) =>
    f().catch((e) => toast.add({ title: "Could not start", description: String(e) }));

  let line = state?.message ?? "";
  if (state?.current) {
    const c = state.current;
    line = `${c.itemId}: ${PHASE_LABEL[c.phase] ?? c.phase}${c.attempt > 1 ? ` · attempt ${c.attempt}` : ""}`;
  } else if (mode === "waitingLimit" && state?.waitUntil) {
    line = `${state.message ?? "Holding"} · resumes ${time(state.waitUntil)}`;
  } else if (mode === "waitingSlot") {
    line = "Waiting for another project to finish";
  } else if (state?.resumeOffer && mode === "stopped") {
    line = "Was running when Baton quit";
  }

  return (
    <div className="flex min-w-0 items-center gap-2">
      {line && <span className="truncate text-sm text-muted-foreground">{line}</span>}
      {active ? (
        <>
          <Button size="sm" variant="outline" onClick={() => call(() => runnerPause(dir))} disabled={mode === "pausing"}>
            <Pause />
            Pause
          </Button>
          {state?.current && (
            <Button size="icon-sm" variant="ghost" aria-label="Stop now" onClick={() => call(() => runnerStop(dir))}>
              <Square />
            </Button>
          )}
        </>
      ) : (
        <Button size="sm" onClick={() => call(() => runnerStart(dir))}>
          <Play />
          {state?.resumeOffer || mode === "blocked" ? "Resume" : "Start"}
        </Button>
      )}
    </div>
  );
}
