import { StatusDot, type StatusDotState } from "@amit-kap/glaze/components/status-dot";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@amit-kap/glaze/components/sidebar";
import type { Project, ProjectState } from "../lib/api";
import { NativeSelect, NativeSelectOption } from "@amit-kap/glaze/components/native-select";
import { useState } from "react";
import { SORTS, SORT_LABEL, sortProjects, type SortKey } from "../lib/sortProjects";
import { MODE_LABEL } from "./RunControls";

const SORT_KEY = "baton.sort";

function savedSort(): SortKey {
  const v = localStorage.getItem(SORT_KEY);
  return SORTS.find((k) => k === v) ?? "az";
}

interface Props {
  projects: Project[];
  selected: string | null;
  onSelect: (path: string) => void;
  states: Record<string, ProjectState>;
  footer?: React.ReactNode;
}

/** "1.0 · iterate · 11 open": what the concept header says, where it says it. */
function meta(p: Project) {
  const open = p.open && `${p.open} open`;
  return [p.version, p.phase ?? p.kind, open].filter(Boolean).join(" · ");
}

const DOT: Record<ProjectState["mode"], StatusDotState> = {
  stopped: "off",
  running: "busy",
  pausing: "active",
  waitingLimit: "active",
  waitingSlot: "active",
  blocked: "error",
};

export function ProjectList({ projects, selected, onSelect, states, footer }: Props) {
  const [sort, setSort] = useState<SortKey>(savedSort);
  const sorted = sortProjects(projects, sort, Object.fromEntries(Object.entries(states).map(([k, s]) => [k, s.mode])));
  return (
    <Sidebar collapsible="none" className="h-full w-full">
      <div data-tauri-drag-region className="h-12 shrink-0" />
      <div className="px-2 pb-2">
        <NativeSelect
          size="sm"
          aria-label="Sort projects"
          value={sort}
          onChange={(e) => {
            const k = e.target.value as SortKey;
            setSort(k);
            localStorage.setItem(SORT_KEY, k);
          }}
          className="w-full"
        >
          {SORTS.map((k) => (
            <NativeSelectOption key={k} value={k}>
              {SORT_LABEL[k]}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>
      <SidebarContent>
        <SidebarGroup className="p-2 pt-0">
          <SidebarMenu className="gap-1">
            {sorted.map((p) => (
              <SidebarMenuItem key={p.path}>
                <SidebarMenuButton
                  isActive={p.path === selected}
                  onClick={() => onSelect(p.path)}
                  className="h-auto flex-col items-stretch gap-1 p-2"
                >
                  <span className="flex items-center gap-2">
                    <span dir="auto" className="min-w-0 truncate text-sm font-medium">{p.name}</span>
                    <span className="ml-auto flex shrink-0 items-center gap-1 text-xs font-normal text-muted-foreground">
                      <StatusDot state={DOT[states[p.path]?.mode ?? "stopped"]} />
                      {MODE_LABEL[states[p.path]?.mode ?? "stopped"]}
                    </span>
                  </span>
                  {meta(p) && <span className="truncate text-xs font-normal text-muted-foreground">{meta(p)}</span>}
                  {/* a <p>, not a <span>: the menu button truncates its last span to one line */}
                  {p.next && <p dir="auto" className="line-clamp-2 text-xs font-normal break-words text-muted-foreground">{p.next}</p>}
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>
      {footer && <SidebarFooter className="p-0">{footer}</SidebarFooter>}
    </Sidebar>
  );
}
