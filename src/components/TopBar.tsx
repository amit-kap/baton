import { GitBranch } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@amit-kap/glaze/components/tooltip";
import { runnerSetMaxItems, type Project, type ProjectState } from "../lib/api";
import type { Effort, Model } from "../lib/backlog";
import { errorToast } from "../lib/notify";
import { EffortSelect, ModelSelect, OptionSelect } from "./ModelSelects";
import { RunControls } from "./RunControls";
import { StatusLabel, runStatus } from "./RunStatus";

interface Props {
  project: Project | undefined;
  /** The branch the board was read from. */
  branch: string | null;
  state: ProjectState | undefined;
  /** The project's default model and effort; items without their own use it. */
  setting: { model: Model; effort: Effort };
  onSetting: (model: Model, effort: Effort) => void;
  /** The board puts its own button here when it has one to show. */
  actionsRef: (el: HTMLDivElement | null) => void;
  /** No sidebar to its left: leave room for the window's buttons. */
  inset?: boolean;
}

const ITEMS = ["1", "2", "3"] as const;

/**
 * The bar over the board. Left: which project, its version, branch and what it is doing.
 * Right: how it runs (model, effort, items at once) and Start, Pause, Stop.
 */
export function TopBar({ project, branch, state, setting, onSetting, actionsRef, inset }: Props) {
  const off = branch !== null && branch !== "main";
  const status = runStatus(state);
  return (
    <header data-tauri-drag-region className={`@container flex h-12 shrink-0 items-center gap-3 border-b border-border pr-4 ${inset ? "pl-20" : "pl-4"}`}>
      {project && (
        <h1 dir="auto" title={project.name} className="pointer-events-none min-w-12 max-w-64 shrink truncate text-base font-semibold">
          {project.name}
        </h1>
      )}
      {project?.version && (
        <span title="Version" className="pointer-events-none shrink-0 rounded-sm bg-muted px-2 font-mono text-xs/5 text-muted-foreground @max-2xl:hidden">
          {project.version}
        </span>
      )}
      {branch && (
        <Tooltip>
          <TooltipTrigger
            render={<span />}
            data-status={off ? "needs" : undefined}
            className={`flex min-w-0 shrink-[2] items-center gap-1 rounded-sm text-xs/5 ${off ? "bg-status/10 px-2 text-status" : "text-muted-foreground"}`}
          >
            <GitBranch size={12} aria-hidden className="shrink-0" />
            <span className="truncate">{branch}</span>
          </TooltipTrigger>
          <TooltipContent>{off ? "Not on main: board edits are not on main and won't run" : "The checked-out branch"}</TooltipContent>
        </Tooltip>
      )}
      {status && <StatusLabel status={status} long className="pointer-events-none shrink-[3] @max-3xl:hidden" />}
      {project && (
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <div ref={actionsRef} className="flex shrink-0 items-center" />
          <div role="group" aria-label="How this project runs" className="flex items-center gap-1">
            <ModelSelect title="Model for items that have none of their own" model={setting.model} onModel={(m) => onSetting(m, setting.effort)} />
            <EffortSelect title="Effort for items that have none of their own" effort={setting.effort} onEffort={(e) => onSetting(setting.model, e)} />
            <OptionSelect
              label="Items at once"
              title="How many items this project works on at the same time"
              value={String(state?.maxItems ?? 1)}
              options={ITEMS}
              format={(n) => `${n} at once`}
              onChange={(v) => runnerSetMaxItems(project.path, Number(v)).catch((e) => errorToast("Could not save items at once", e))}
            />
          </div>
          <RunControls dir={project.path} state={state} />
        </div>
      )}
    </header>
  );
}
