import { GitBranch } from "lucide-react";
import { SegmentedControl } from "@amit-kap/glaze/components/segmented-control";
import { Tooltip, TooltipContent, TooltipTrigger } from "@amit-kap/glaze/components/tooltip";
import { runnerSetMaxItems, type Project, type ProjectState } from "../lib/api";
import { EFFORTS, MODELS, type Effort, type Model } from "../lib/backlog";
import { errorToast } from "../lib/notify";
import { TitledSelect, capital } from "./ModelSelects";
import { RunControls } from "./RunControls";

interface Props {
  project: Project | undefined;
  /** The branch the board was read from. */
  branch: string | null;
  /** Commits on main, read live; shown after the version. */
  build: number | null;
  state: ProjectState | undefined;
  /** The project's default model and effort; items without their own use it. */
  setting: { model: Model; effort: Effort };
  onSetting: (model: Model, effort: Effort) => void;
  /** The board puts its own button here when it has one to show. */
  actionsRef: (el: HTMLDivElement | null) => void;
  /** No sidebar to its left: leave room for the window's buttons. */
  inset?: boolean;
  /** Board or Stats for the project; null while the all-projects Stats view shows. */
  view: "board" | "stats" | null;
  onView: (view: "board" | "stats") => void;
}

const ITEMS = ["1", "2", "3"] as const;

/**
 * The bar over the board. Left: which project, its version and branch, then the Board | Stats switch.
 * Right: how it runs (model, effort, items at once) and Start, Pause, Stop.
 * What the runner says is in the status bar, not here.
 */
export function TopBar({ project, branch, build, state, setting, onSetting, actionsRef, inset, view, onView }: Props) {
  const off = branch !== null && branch !== "main";
  return (
    <header data-tauri-drag-region className={`@container flex h-12 shrink-0 items-center gap-3 border-b border-border pr-4 ${inset ? "pl-24" : "pl-4"}`}>
      {project && (
        <h1 dir="auto" title={project.name} className="pointer-events-none min-w-12 max-w-64 shrink truncate text-base font-semibold">
          {project.name}
        </h1>
      )}
      {project && (project.version || build !== null) && (
        <span title="Version" className="pointer-events-none shrink-0 rounded-sm bg-muted px-2 font-mono text-xs/5 text-muted-foreground @max-2xl:hidden">
          {[project.version?.replace(/\s*\(build \d+\)$/, "").replace(/^build \d+$/, ""), build !== null ? `(build ${build})` : ""].filter(Boolean).join(" ")}
        </span>
      )}
      {branch && (
        <Tooltip>
          <TooltipTrigger render={<span />} className="flex min-w-0 shrink-[2] items-center gap-1 text-xs/5 text-muted-foreground">
            <GitBranch size={12} aria-hidden className="shrink-0" />
            <span className="truncate">{branch}</span>
          </TooltipTrigger>
          <TooltipContent className="max-w-64">
            {off ? `This board shows ${branch}. Baton runs items from main, so an edit made here while paused runs after ${branch} is merged.` : "The checked-out branch"}
          </TooltipContent>
        </Tooltip>
      )}
      {view === null && (
        <h1 className="pointer-events-none shrink-0 text-base font-semibold">All projects</h1>
      )}
      {project && view && (
        <SegmentedControl
          label="View"
          className="shrink-0"
          size="sm"
          value={view}
          onValueChange={onView}
          options={[
            { value: "board", label: "Board" },
            { value: "stats", label: "Stats" },
          ]}
        />
      )}
      {project && (
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <div ref={actionsRef} className="flex shrink-0 items-center" />
          <div role="group" aria-label="How this project runs" className="flex items-center gap-1">
            <TitledSelect title="Default model" value={setting.model} options={MODELS} format={capital} onChange={(m) => onSetting(m as Model, setting.effort)} />
            <TitledSelect title="Default effort" value={setting.effort} options={EFFORTS} format={capital} onChange={(e) => onSetting(setting.model, e as Effort)} />
            <TitledSelect
              title="Items at once"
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
