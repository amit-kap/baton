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
import { MODE_LABEL } from "./RunControls";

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
  return (
    <Sidebar collapsible="none" className="h-full w-full">
      <div data-tauri-drag-region className="h-12 shrink-0" />
      <SidebarContent>
        <SidebarGroup className="p-2 pt-0">
          <SidebarMenu className="gap-1">
            {projects.map((p) => (
              <SidebarMenuItem key={p.path}>
                <SidebarMenuButton
                  isActive={p.path === selected}
                  onClick={() => onSelect(p.path)}
                  className="h-auto flex-col items-stretch gap-1 p-2"
                >
                  <span className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium">{p.name}</span>
                    <span className="ml-auto flex shrink-0 items-center gap-1 text-xs font-normal text-muted-foreground">
                      <StatusDot state={DOT[states[p.path]?.mode ?? "stopped"]} />
                      {MODE_LABEL[states[p.path]?.mode ?? "stopped"]}
                    </span>
                  </span>
                  {meta(p) && <span className="truncate text-xs font-normal text-muted-foreground">{meta(p)}</span>}
                  {/* a <p>, not a <span>: the menu button truncates its last span to one line */}
                  {p.next && <p className="line-clamp-2 text-xs font-normal text-muted-foreground">{p.next}</p>}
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
