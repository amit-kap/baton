import { GitBranch } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { SidebarProvider } from "@amit-kap/glaze/components/sidebar";
import { Toaster } from "@amit-kap/glaze/components/toast";
import { Spinner } from "@amit-kap/glaze/components/spinner";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@amit-kap/glaze/components/resizable";
import { Board } from "./components/Board";
import { ProjectList } from "./components/ProjectList";
import { RunControls } from "./components/RunControls";
import { UsagePanel } from "./components/UsagePanel";
import { ModelSelects } from "./components/ModelSelects";
import { listProjects, onBoardChanged, projectsRoot, runnerAnswer, runnerStop, setCardModel, type Project, type ProjectState } from "./lib/api";
import { PROJECT_KEY, projectSetting, type Effort, type Model } from "./lib/backlog";
import { useCardModels } from "./lib/useCardModels";
import { useRunner } from "./lib/useRunner";
import { useBoard } from "./lib/useBoard";
import { errorToast } from "./lib/notify";

const STORAGE_KEY = "baton.project";
const LAYOUT_KEY = "baton.layout";

/** The sidebar width Amit last dragged to, if any. */
function savedLayout() {
  try {
    return JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? "null") ?? undefined;
  } catch {
    return undefined;
  }
}

export default function App() {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dir, setDir] = useState<string | null>(null);
  const [initialLayout] = useState(savedLayout);

  const loadProjects = useCallback(async () => {
    try {
      const list = await listProjects(await projectsRoot());
      setProjects(list);
      setDir((cur) => {
        const want = cur ?? localStorage.getItem(STORAGE_KEY);
        return list.find((p) => p.path === want)?.path ?? list[0]?.path ?? null;
      });
    } catch (e) {
      setError(String(e));
    }
  }, []);

  // The headers change when an agent or Amit edits a concept.md: refresh on
  // a change in the open project, and whenever the window comes back.
  useEffect(() => {
    loadProjects();
    const unlisten = onBoardChanged(() => loadProjects());
    window.addEventListener("focus", loadProjects);
    return () => {
      unlisten.then((f) => f());
      window.removeEventListener("focus", loadProjects);
    };
  }, [loadProjects]);

  const choose = (path: string) => {
    localStorage.setItem(STORAGE_KEY, path);
    setDir(path);
  };

  const board = useBoard(dir);
  const current = projects?.find((p) => p.path === dir);
  const { snap } = useRunner((projects ?? []).map((p) => p.path));
  const states: Record<string, ProjectState> = Object.fromEntries((snap?.projects ?? []).map((s) => [s.path, s]));
  const runState = dir ? states[dir] : undefined;
  // The project's default model and effort; items without their own setting use it.
  const projectModel = projectSetting(useCardModels(dir));
  const saveProjectModel = (model: Model, effort: Effort) =>
    dir && setCardModel(dir, PROJECT_KEY, model, effort).catch((e) => errorToast("Could not save the project model", e));
  const answer = async (id: string, text: string) => {
    if (!dir) return;
    try {
      await runnerAnswer(dir, id, text);
    } catch (e) {
      errorToast("Could not send the answer", e);
      throw e;
    }
  };

  return (
    <Toaster>
      <SidebarProvider className="h-full min-h-0">
        <ResizablePanelGroup
          orientation="horizontal"
          defaultLayout={initialLayout}
          onLayoutChanged={(l) => localStorage.setItem(LAYOUT_KEY, JSON.stringify(l))}
          className="bg-background text-foreground"
        >
          {projects && projects.length > 0 && (
            <>
              <ResizablePanel id="sidebar" defaultSize="256px" minSize="200px" maxSize="480px">
                <ProjectList
                  projects={projects}
                  selected={dir}
                  onSelect={choose}
                  states={states}
                  footer={snap && <UsagePanel usage={snap.usage} config={snap.config} />}
                />
              </ResizablePanel>
              <ResizableHandle />
            </>
          )}
          <ResizablePanel id="board" minSize="480px">
          <main className="flex h-full min-w-0 flex-col">
            <header data-tauri-drag-region className="flex h-12 shrink-0 items-center gap-4 px-4">
              {current && <h1 dir="auto" title={current.name} className="pointer-events-none min-w-0 max-w-64 truncate text-base font-semibold">{current.name}</h1>}
              {dir && (
                <ModelSelects
                  className="shrink-0"
                  model={projectModel.model}
                  effort={projectModel.effort}
                  onModel={(m) => saveProjectModel(m, projectModel.effort)}
                  onEffort={(e) => saveProjectModel(projectModel.model, e)}
                />
              )}
              {board.branch && board.branch !== "main" && (
                <p className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
                  <GitBranch size={12} aria-hidden className="shrink-0" />
                  <span className="truncate">On {board.branch}: board edits are not on main and won't run</span>
                </p>
              )}
              {dir && (
                <div className="ml-auto min-w-0">
                  <RunControls dir={dir} state={runState} />
                </div>
              )}
            </header>
            {error || board.error ? (
              <p className="p-4 text-sm text-destructive">{error ?? board.error}</p>
            ) : projects && !projects.length ? (
              <p className="p-4 text-sm text-muted-foreground">No develop projects found.</p>
            ) : board.loading || !projects ? (
              <div className="flex flex-1 items-center justify-center">
                <Spinner />
              </div>
            ) : board.backlog === null ? (
              <p className="p-4 text-sm text-muted-foreground">This project has no backlog.md.</p>
            ) : (
              <Board
                backlog={board.backlog}
                changelog={board.changelog}
                apply={board.apply}
                dir={dir ?? ""}
                onStopNow={() => dir && runnerStop(dir).catch((e) => errorToast("Could not stop", e))}
                liveId={runState?.current?.itemId ?? null}
                liveRun={runState?.current ?? null}
                onAnswer={answer}
              />
            )}
          </main>
          </ResizablePanel>
        </ResizablePanelGroup>
      </SidebarProvider>
    </Toaster>
  );
}
