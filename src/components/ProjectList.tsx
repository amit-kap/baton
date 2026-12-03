import { Badge } from "@amit-kap/glaze/components/badge";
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

export function ProjectList({ projects, selected, onSelect, states, footer }: Props) {
  return (
    <Sidebar collapsible="none" className="h-full w-72 shrink-0 border-r border-border">
      <div data-tauri-drag-region className="h-12 shrink-0" />
      <SidebarContent>
        <SidebarGroup>
          <SidebarMenu className="gap-1">
            {projects.map((p) => (
              <SidebarMenuItem key={p.path}>
                <SidebarMenuButton
                  isActive={p.path === selected}
                  onClick={() => onSelect(p.path)}
                  className="h-auto flex-col items-stretch gap-1 py-2"
                >
                  <span className="flex items-center gap-2">
                    <span className="truncate font-medium">{p.name}</span>
                    <Badge variant={states[p.path] && states[p.path].mode !== "stopped" ? "default" : "outline"} className="ml-auto shrink-0">
                      {MODE_LABEL[states[p.path]?.mode ?? "stopped"]}
                    </Badge>
                  </span>
                  {meta(p) && <span className="text-xs text-muted-foreground">{meta(p)}</span>}
                  {p.next && <span className="line-clamp-2 text-xs text-muted-foreground">{p.next}</span>}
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
