import { GitBranch, SlidersHorizontal } from "lucide-react";
import { Button } from "@amit-kap/glaze/components/button";
import { Popover, PopoverContent, PopoverTrigger } from "@amit-kap/glaze/components/popover";
import { SegmentedControl } from "@amit-kap/glaze/components/segmented-control";
import { Tooltip, TooltipContent, TooltipTrigger } from "@amit-kap/glaze/components/tooltip";
import { runnerSetMaxItems, type Project, type ProjectState } from "../lib/api";
import { settingLabel, type Effort, type Model } from "../lib/backlog";
import { errorToast } from "../lib/notify";
import { EffortSelect, ModelSelect } from "./ModelSelects";
import { RunControls } from "./RunControls";

interface Props {
  project: Project | undefined;
  /** The branch the board was read from. */
  branch: string | null;
  state: ProjectState | undefined;
  /** The project's default model and effort; items without their own use it. */
  setting: { model: Model; effort: Effort };
  onSetting: (model: Model, effort: Effort) => void;
  /** The board puts its own buttons here. */
  actionsRef: (el: HTMLDivElement | null) => void;
  /** No sidebar to its left: leave room for the window's buttons. */
  inset?: boolean;
}

const ITEMS = ["1", "2", "3"] as const;

/** How this project runs: the default model and effort, and how many items at once. */
function RunSettings({ dir, state, setting, onSetting }: { dir: string } & Pick<Props, "state" | "setting" | "onSetting">) {
  const max = state?.maxItems ?? 1;
  return (
    <Popover>
      <Tooltip>
        <TooltipTrigger
          render={
            <PopoverTrigger
              render={<Button variant="ghost" size="sm" aria-label={`Run settings: ${settingLabel(setting.model, setting.effort)}, ${max} at once`} className="text-muted-foreground" />}
            />
          }
        >
          <SlidersHorizontal />
          <span className="tabular-nums @max-4xl:hidden">
            {settingLabel(setting.model, setting.effort)} · {max} at once
          </span>
        </TooltipTrigger>
        <TooltipContent>Run settings</TooltipContent>
      </Tooltip>
      <PopoverContent align="end" className="w-64">
        <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 text-sm">
          <dt id="run-model" className="text-muted-foreground">
            Model
          </dt>
          <dd>
            <ModelSelect labelledBy="run-model" className="w-full" model={setting.model} onModel={(m) => onSetting(m, setting.effort)} />
          </dd>
          <dt id="run-effort" className="text-muted-foreground">
            Effort
          </dt>
          <dd>
            <EffortSelect labelledBy="run-effort" className="w-full" effort={setting.effort} onEffort={(e) => onSetting(setting.model, e)} />
          </dd>
          <dt className="text-muted-foreground">Items at once</dt>
          <dd>
            <SegmentedControl
              label="Items at once"
              size="sm"
              className="w-full"
              value={String(max) as (typeof ITEMS)[number]}
              onValueChange={(v) => runnerSetMaxItems(dir, Number(v)).catch((e) => errorToast("Could not save items at once", e))}
              options={ITEMS.map((n) => ({ value: n, label: n }))}
            />
          </dd>
        </dl>
      </PopoverContent>
    </Popover>
  );
}

/** The bar over the board: which project, its version and branch, then everything you can do, on the right. */
export function TopBar({ project, branch, state, setting, onSetting, actionsRef, inset }: Props) {
  const off = branch !== null && branch !== "main";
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
            className={`flex min-w-0 shrink-[2] items-center gap-1 rounded-sm px-2 text-xs/5 ${off ? "bg-status/10 text-status" : "text-muted-foreground"}`}
          >
            <GitBranch size={12} aria-hidden className="shrink-0" />
            <span className="truncate">{branch}</span>
          </TooltipTrigger>
          <TooltipContent>{off ? "Not on main: board edits are not on main and won't run" : "The checked-out branch"}</TooltipContent>
        </Tooltip>
      )}
      {project && (
        <div className="ml-auto flex min-w-0 items-center gap-2">
          <div ref={actionsRef} className="flex shrink-0 items-center gap-1" />
          <RunSettings dir={project.path} state={state} setting={setting} onSetting={onSetting} />
          <RunControls dir={project.path} state={state} />
        </div>
      )}
    </header>
  );
}
