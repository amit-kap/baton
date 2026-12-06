import { useEffect, useState } from "react";
import { ChartLine, Ellipsis, FolderSearch, GitBranch, ListFilter, Pause, Play, Plus, Search, Trash2, X } from "lucide-react";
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
  revealPath,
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
import { agoLong, ago } from "../lib/time";
import type { ProjectStats } from "../lib/useProjectStats";
import { LiveGlyph } from "./ui/LiveGlyph";
import { StatusIcon, runStatus } from "./RunStatus";
import { Tooltip, TooltipContent, TooltipTrigger } from "@amit-kap/glaze/components/tooltip";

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
  /** Whether the all-projects Stats view is showing (then no project is selected). */
  statsOpen: boolean;
  onAllStats: () => void;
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
  const found = runStatus(state, stats);
  const status = found?.note ? null : found;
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

  // Every row has the same two lines, whatever the project's state or data: the name with its state as one icon
  // beside it, then branch, open items and last change. The menu has its own place at the end of the name's line.
  return (
    <SidebarMenuItem
      onContextMenu={(e) => {
        // Same menu as the button; Base UI's ContextMenu trigger broke dragging in WebKit.
        e.preventDefault();
        setMenuOpen(true);
      }}
    >
      <SidebarMenuButton isActive={active} onClick={onSelect} title={project.path} className="h-auto flex-col items-stretch gap-0 px-2 py-1">
        <span className="flex h-6 items-center gap-2 pr-6">
          <span dir="auto" title={project.name} className="min-w-0 truncate text-left text-sm font-medium">
            {project.name}
          </span>
          {status && <StatusIcon status={status} />}
        </span>
        <span className="flex h-6 items-center gap-1 text-xs font-normal text-muted-foreground">
          <span title={branchOff ? `This board shows ${project.branch}; Baton runs items from main` : undefined} className="flex min-w-0 items-center gap-1">
            <GitBranch aria-hidden className="size-3 shrink-0" />
            <span className="truncate">{project.branch ?? "No branch"}</span>
          </span>
          <span aria-hidden>·</span>
          <span className="shrink-0 tabular-nums">{open} open</span>
          {project.backlogChanged !== null && (
            <>
              <span aria-hidden>·</span>
              <span title={`Backlog changed ${agoLong(project.backlogChanged)}`} className="shrink-0 tabular-nums">
                {ago(project.backlogChanged)} ago
              </span>
            </>
          )}
        </span>
      </SidebarMenuButton>
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger
          render={<Button variant="ghost" size="icon-sm" aria-label={`Actions for ${project.name}`} />}
          className="absolute top-1 right-1 opacity-0 transition-opacity duration-(--duration-fast) group-focus-within/menu-item:opacity-100 group-hover/menu-item:opacity-100 data-popup-open:opacity-100"
        >
          <Ellipsis />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-48">
          <DropdownMenuItem onClick={toggle}>
            {runner ? <Pause /> : <Play />}
            {runner ? "Pause" : "Start"}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => revealPath(project.path).catch((e) => errorToast("Could not show the folder", e))}>
            <FolderSearch />
            Reveal in Finder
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

export function ProjectList({ projects, selected, onSelect, statsOpen, onAllStats, states, stats, onChanged }: Props) {
  const [sort, setSort] = useState<SortKey>(savedSort);
  const [show, setShow] = useState<GroupKey[]>(savedGroups);
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const closeSearch = () => {
    setQuery("");
    setSearching(false);
  };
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
      <div data-tauri-drag-region className="flex h-12 shrink-0 items-center justify-end gap-1 px-2 text-muted-foreground">
        <Tooltip>
          <TooltipTrigger
            render={<Button variant="ghost" size="icon" aria-label="Search projects" aria-pressed={searching} onClick={() => (searching ? closeSearch() : setSearching(true))} />}
          >
            <Search />
          </TooltipTrigger>
          <TooltipContent>Search projects</TooltipContent>
        </Tooltip>
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger render={<DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label="Sort and filter" className="relative" />} />}>
              <ListFilter />
              {filtered && <span aria-hidden className="absolute top-0.5 right-0.5 size-1.5 rounded-full bg-primary" />}
            </TooltipTrigger>
            <TooltipContent>Sort and filter</TooltipContent>
          </Tooltip>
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
        <Tooltip>
          <TooltipTrigger render={<Button variant="ghost" size="icon" aria-label="Stats for all projects" aria-pressed={statsOpen} onClick={onAllStats} />}>
            <ChartLine />
          </TooltipTrigger>
          <TooltipContent>Stats for all projects</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger render={<Button variant="ghost" size="icon" aria-label="Add project" onClick={() => void add()} />}>
            <Plus />
          </TooltipTrigger>
          <TooltipContent>Add a project folder</TooltipContent>
        </Tooltip>
      </div>
      {searching && (
        <div className="px-2 pb-2">
          <InputGroup>
            <InputGroupAddon>
              <Search />
            </InputGroupAddon>
            <InputGroupInput
              autoFocus
              aria-label="Search projects"
              placeholder="Search projects"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onBlur={() => !query && setSearching(false)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  closeSearch();
                }
              }}
            />
            <InputGroupAddon align="inline-end">
              <InputGroupButton size="icon-xs" aria-label="Close search" onClick={closeSearch}>
                <X />
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
        </div>
      )}
      <SidebarContent className="gap-4">
        {arranged.length === 0 ? (
          <div className="flex flex-col items-center gap-2 p-4 text-center text-sm text-muted-foreground">
            <p>{query ? "No projects match" : filtered ? "Nothing in the groups shown" : "No projects match"}</p>
            {query && (
              <Button variant="ghost" size="sm" onClick={closeSearch}>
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
