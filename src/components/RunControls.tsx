import { Pause, Play, Square } from "lucide-react";
import { Button } from "@amit-kap/glaze/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@amit-kap/glaze/components/tooltip";
import { runnerPause, runnerStart, runnerStop, type ProjectState } from "../lib/api";
import { errorToast } from "../lib/notify";

/** Start, Pause and Stop now for one project. */
export function RunControls({ dir, state }: { dir: string; state: ProjectState | undefined }) {
  const mode = state?.mode ?? "stopped";
  const active = mode !== "stopped" && mode !== "blocked";
  const call = (f: () => Promise<unknown>, failed: string) => f().catch((e) => errorToast(failed, e));

  if (!active) {
    return (
      <Button size="sm" onClick={() => call(() => runnerStart(dir), "Could not start")}>
        <Play />
        {state?.resumeOffer || mode === "blocked" ? "Resume" : "Start"}
      </Button>
    );
  }
  return (
    <>
      {(state?.running.length ?? 0) > 0 && (
        <Tooltip>
          <TooltipTrigger render={<Button size="sm" variant="ghost" onClick={() => call(() => runnerStop(dir), "Could not stop")} />}>
            <Square />
            <span className="@max-3xl:hidden">Stop now</span>
          </TooltipTrigger>
          <TooltipContent>Interrupts the items in flight; their work stays on their branches</TooltipContent>
        </Tooltip>
      )}
      <Tooltip>
        <TooltipTrigger render={<Button size="sm" variant="outline" onClick={() => call(() => runnerPause(dir), "Could not pause")} disabled={mode === "pausing"} />}>
          <Pause />
          Pause
        </TooltipTrigger>
        <TooltipContent>Finishes the items in flight, then starts no new one</TooltipContent>
      </Tooltip>
    </>
  );
}
