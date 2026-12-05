import { useEffect, useState } from "react";
import { CircleAlert, Ellipsis, GitBranch, Hourglass, ListFilter, MessageCircleQuestion, Pause, Play, Plus, RotateCcw, Search, Trash2, X, FolderOpen } from "lucide-react";
import { Button } from "@amit-kap/glaze/components/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@amit-kap/glaze/components/dropdown-menu";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@amit-kap/glaze/components/input-group";
import { Sidebar, SidebarContent, SidebarGroup, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@amit-kap/glaze/components/sidebar";
import { toast } from "@amit-kap/glaze/components/toast";
import {
  addProject,
  openPath,
  pickFolder,
  removeProject,
  restoreProject,
  runnerPause,
  runnerStart,
  type Project,
  type ProjectState,
} from "../lib/api";
import { errorToast } from "../lib/notify";
import { GROUPS, GROUP_LABEL, SORTS, SORT_LABEL, arrange, type GroupKey, type SortKey } from "../lib/projectList";
import { agoLong, ago, clock, elapsed } from "../lib/time";
import type { ProjectStats } from "../lib/useProjectStats";
import { LiveGlyph } from "./ui/LiveGlyph";
import { PHASE_LABEL } from "./RunControls";

const SORT_KEY = "baton.sort";
const GROUPS_KEY = "baton.groups";

function savedSort(): SortKey {
  const v = localStorage.getItem(SORT_KEY);
  return SORTS.find((k) => k === v) ?? "az";
}

function savedGroups(): GroupKey[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(GROUPS_KEY) ?? "null");
    if (Array.isArray(v)) return GROUPS.filter((g) => v.includes(g));
  } catch {
    // fall through to all groups
  }
  return [...GROUPS];
}

interface Props {
  projects: Project[];
  selected: string | null;
  onSelect: (path: string) => void;
  states: Record<string, ProjectState>;
  stats: Record<string, ProjectStats>;
  /** Called after a project was added, removed or restored, so the caller reloads the list. */
  onChanged: () => void;
}

/** Re-renders every 30 seconds so elapsed times stay current. */
function useTick(ms = 30000) {
  const [, set] = useState(0);
  useEffect(() => {
    const t = setInterval(() => set((n) => n + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
}

/** The third line: what the runner is doing, or what needs the user. Null when there is nothing to say. */
function statusLine(state: ProjectState | undefined, stats: ProjectStats | undefined) {
  const running = state?.running ?? [];
  const first = running[0];
  const needs = stats?.needs ?? 0;
  let node: React.ReactNode = null;
  let status: "wip" | "error" | "needs" | null = null;
  let title = "";
  let right: React.ReactNode = null;

  if (state?.mode === "running" && first) {
    status = "wip";
    title = `${first.itemId} · ${PHASE_LABEL[first.phase] ?? first.phase}`;
    node = (
      <>
        <LiveGlyph className="text-status" />
        <span className="live-text truncate">{title}</span>
        {running.length > 1 && <span className="shrink-0 text-muted-foreground">+{running.length - 1}</span>}
      </>
    );
    right = <span className="ml-auto shrink-0 tabular-nums">{elapsed(first.startedAt)}</span>;
  } else if (state?.mode === "pausing") {
    title = `Pausing after ${first?.itemId ?? state.current?.itemId ?? "this item"}`;
    node = (
      <>
        <Pause className="size-3 shrink-0" />
        <span className="truncate">{title}</span>
      </>
    );
  } else if (state?.mode === "waitingLimit") {
    title = state.waitUntil ? `Holding until ${clock(state.waitUntil)}` : "Holding";
    node = (
      <>
        <Hourglass className="size-3 shrink-0" />
        <span className="truncate">{title}</span>
      </>
    );
  } else if (state?.mode === "waitingSlot") {
    title = "Waiting for a slot";
    node = (
      <>
        <Hourglass className="size-3 shrink-0" />
        <span className="truncate">{title}</span>
      </>
    );
  } else if (state?.mode === "blocked") {
    status = "error";
    title = state.message ?? "Blocked";
    node = (
      <>
        <CircleAlert className="size-3 shrink-0 text-status" />
        <span className="truncate">{title}</span>
      </>
    );
  } else if (needs > 0) {
    status = "needs";
    title = needs === 1 ? "1 needs input" : `${needs} need input`;
    node = (
      <>
        <MessageCircleQuestion className="size-3 shrink-0 text-status" />
        <span className="truncate">{title}</span>
      </>
    );
  } else if (state?.resumeOffer) {
    title = "Was running";
    node = (
      <>
        <RotateCcw className="size-3 shrink-0" />
        <span className="truncate">{title}</span>
      </>
    );
  }
  if (!node) return null;
  return (
    <span data-status={status ?? undefined} title={title} className="flex min-w-0 items-center gap-2 text-xs font-normal text-muted-foreground">
      {node}
      {right}
    </span>
  );
}

function Row({
  project,
  group,
  active,
  state,
  stats,
  onSelect,
  onChanged,
}: {
  project: Project;
  group: GroupKey;
  active: boolean;
  state: ProjectState | undefined;
  stats: ProjectStats | undefined;
  onSelect: () => void;
  onChanged: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const open = stats?.open ?? 0;
  const running = group === "running";
  const branchOff = project.branch !== null && project.branch !== "main";
  const line = statusLine(state, stats);
  const runner = state?.mode === "running" || state?.mode === "pausing" || state?.mode === "waitingLimit" || state?.mode === "waitingSlot";

  const toggle = () => {
    const act = runner ? runnerPause : runnerStart;
    act(project.path).catch((e) => errorToast(runner ? "Could not pause" : "Could not start", e));
  };
  const remove = async () => {
    try {
      await removeProject(project.path);
      onChanged();
      toast.add({
        title: `Removed ${project.name}`,
        actionProps: {
          children: "Undo",
          onClick: () => {
            (project.added ? addProject(project.path) : restoreProject(project.path))
              .then(onChanged)
              .catch((e) => errorToast("Could not restore the project", e));
          },
        },
      });
    } catch (e) {
      errorToast("Could not remove the project", e);
    }
  };

  return (
    <SidebarMenuItem
      onContextMenu={(e) => {
        // Same menu as the button; Base UI's ContextMenu trigger broke dragging in WebKit.
        e.preventDefault();
        setMenuOpen(true);
      }}
    >
      <SidebarMenuButton isActive={active} onClick={onSelect} title={project.path} className="h-auto flex-col items-stretch gap-1 p-2">
        {running && (
          <span data-status="wip" aria-hidden className="pointer-events-none absolute top-2 bottom-2 left-0 w-0.5 rounded-full bg-status" />
        )}
        <span className="flex items-center gap-2">
          <span dir="auto" title={project.name} className="min-w-0 truncate text-sm font-medium">
            {project.name}
          </span>
          {open > 0 && (
            <span
              title={`${open} open`}
              className="ml-auto shrink-0 text-xs font-normal tabular-nums text-muted-foreground group-focus-within/menu-item:invisible group-hover/menu-item:invisible"
            >
              {open}
            </span>
          )}
        </span>
        <span className="flex items-center gap-2 text-xs font-normal text-muted-foreground">
          {project.branch !== null && (
            <span
              data-status={branchOff ? "needs" : undefined}
              title={branchOff ? "Not on main: board edits won't run" : undefined}
              className={`flex min-w-0 items-center gap-1 ${branchOff ? "text-status" : ""}`}
            >
              <GitBranch className="size-3 shrink-0" />
              <span className="truncate">{project.branch}</span>
            </span>
          )}
          {project.backlogChanged !== null && (
            <span title={agoLong(project.backlogChanged)} className="ml-auto shrink-0 tabular-nums">
              {ago(project.backlogChanged)}
            </span>
          )}
        </span>
        {line}
      </SidebarMenuButton>
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger
          render={<Button variant="ghost" size="icon-sm" aria-label="Project actions" />}
          className="absolute top-1 right-1 opacity-0 transition-opacity duration-(--duration-fast) group-focus-within/menu-item:opacity-100 group-hover/menu-item:opacity-100 data-popup-open:opacity-100"
        >
          <Ellipsis />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-48">
          <DropdownMenuItem onClick={toggle}>
            {runner ? <Pause /> : <Play />}
            {runner ? "Pause" : "Start"}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => openPath(project.path).catch((e) => errorToast("Could not open the folder", e))}>
            <FolderOpen />
            Open folder
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" disabled={running} onClick={() => void remove()}>
            <Trash2 />
            Remove from Baton
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </SidebarMenuItem>
  );
}

export function ProjectList({ projects, selected, onSelect, states, stats, onChanged }: Props) {
  const [sort, setSort] = useState<SortKey>(savedSort);
  const [show, setShow] = useState<GroupKey[]>(savedGroups);
  const [query, setQuery] = useState("");
  useTick();

  const pickSort = (k: SortKey) => {
    setSort(k);
    localStorage.setItem(SORT_KEY, k);
  };
  const toggleGroup = (g: GroupKey, on: boolean) => {
    const next = GROUPS.filter((x) => (x === g ? on : show.includes(x)));
    setShow(next);
    localStorage.setItem(GROUPS_KEY, JSON.stringify(next));
  };
  const add = async () => {
    try {
      const path = await pickFolder();
      if (!path) return;
      await addProject(path);
      onChanged();
      onSelect(path);
    } catch (e) {
      errorToast("Could not add the project", e);
    }
  };

  const arranged = arrange(projects, { query, sort, show }, states, stats);
  const filtered = show.length < GROUPS.length;

  return (
    <Sidebar collapsible="none" className="h-full w-full">
      <div data-tauri-drag-region className="h-12 shrink-0" />
      <div className="flex items-center gap-1 px-2 pb-2">
        <InputGroup className="min-w-0 flex-1">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            aria-label="Search projects"
            placeholder="Search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && query) {
                e.preventDefault();
                e.stopPropagation();
                setQuery("");
              }
            }}
          />
          {query && (
            <InputGroupAddon align="inline-end">
              <InputGroupButton size="icon-xs" aria-label="Clear search" onClick={() => setQuery("")}>
                <X />
              </InputGroupButton>
            </InputGroupAddon>
          )}
        </InputGroup>
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Sort and filter" className="relative" />}>
            <ListFilter />
            {filtered && <span aria-hidden className="absolute top-0 right-0 size-1.5 rounded-full bg-primary" />}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-48">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Sort</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={sort} onValueChange={(v) => pickSort(v as SortKey)}>
                {SORTS.map((k) => (
                  <DropdownMenuRadioItem key={k} value={k}>
                    {SORT_LABEL[k]}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel>Show</DropdownMenuLabel>
              {GROUPS.map((g) => (
                <DropdownMenuCheckboxItem key={g} checked={show.includes(g)} onCheckedChange={(on) => toggleGroup(g, on)}>
                  {GROUP_LABEL[g]}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button variant="ghost" size="icon-sm" aria-label="Add project" onClick={() => void add()}>
          <Plus />
        </Button>
      </div>
      <SidebarContent className="gap-4">
        {arranged.length === 0 ? (
          <div className="flex flex-col items-center gap-2 p-4 text-center text-sm text-muted-foreground">
            <p>{query ? "No projects match" : filtered ? "Nothing in the groups shown" : "No projects match"}</p>
            {query && (
              <Button variant="ghost" size="sm" onClick={() => setQuery("")}>
                Clear search
              </Button>
            )}
          </div>
        ) : (
          arranged.map(({ group, projects: items }) => (
            <SidebarGroup key={group} className="p-2 pt-0">
              <div className="flex h-6 items-center gap-2 px-2 text-xs font-medium text-muted-foreground">
                {group === "running" && (
                  <span data-status="wip" className="text-status">
                    <LiveGlyph />
                  </span>
                )}
                {group === "needs" && <span data-status="needs" aria-hidden className="size-1.5 rounded-full bg-status" />}
                <span>{GROUP_LABEL[group]}</span>
                <span className="tabular-nums">{items.length}</span>
              </div>
              <SidebarMenu className="gap-0.5">
                {items.map((p) => (
                  <Row
                    key={p.path}
                    project={p}
                    group={group}
                    active={p.path === selected}
                    state={states[p.path]}
                    stats={stats[p.path]}
                    onSelect={() => onSelect(p.path)}
                    onChanged={onChanged}
                  />
                ))}
              </SidebarMenu>
            </SidebarGroup>
          ))
        )}
      </SidebarContent>
    </Sidebar>
  );
}
