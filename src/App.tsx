import { useCallback, useEffect, useState } from "react";
import { CircleAlert, FolderPlus, RotateCw } from "lucide-react";
import { Button } from "@amit-kap/glaze/components/button";
import { SidebarProvider } from "@amit-kap/glaze/components/sidebar";
import { Toaster } from "@amit-kap/glaze/components/toast";
import { Spinner } from "@amit-kap/glaze/components/spinner";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@amit-kap/glaze/components/resizable";
import { Board } from "./components/Board";
import { StatsView } from "./components/StatsView";
import { ProjectList } from "./components/ProjectList";
import { runStatus } from "./components/RunStatus";
import { SettingsDialog } from "./components/SettingsDialog";
import { StatusBar } from "./components/StatusBar";
import { TopBar } from "./components/TopBar";
import { addProject, listProjects, onBoardChanged, pickFolder, projectsRoot, runnerAnswer, runnerStop, setCardModel, type Project, type ProjectState } from "./lib/api";
import { PROJECT_KEY, projectSetting, type Effort, type Model } from "./lib/backlog";
import { useCardModels } from "./lib/useCardModels";
import { useProjectStats } from "./lib/useProjectStats";
import { useRatings } from "./lib/useRatings";
import { useRunner } from "./lib/useRunner";
import { useBoard } from "./lib/useBoard";
import { errorToast, pushNotice } from "./lib/notify";

const STORAGE_KEY = "baton.project";
const LAYOUT_KEY = "baton.layout";
const NO_PROJECTS: Project[] = [];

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
  const [settingsOpen, setSettingsOpen] = useState(false);
  // What the main area shows: a project's board or Stats, or the all-projects Stats. Not saved.
  const [view, setView] = useState<"board" | "stats" | "all">("board");
  const [actions, setActions] = useState<HTMLDivElement | null>(null);

  const loadProjects = useCallback(async () => {
    try {
      const list = await listProjects(await projectsRoot());
      setError(null);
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
    setView("board");
  };

  const list = projects ?? NO_PROJECTS;
  const board = useBoard(dir);
  const current = list.find((p) => p.path === dir);
  const { snap } = useRunner(list.map((p) => p.path));
  const states: Record<string, ProjectState> = Object.fromEntries((snap?.projects ?? []).map((s) => [s.path, s]));
  const { ratings, setRating, pending } = useRatings(dir);
  const stats = useProjectStats(list);
  const runState = dir ? states[dir] : undefined;
  // The project's default model and effort; items without their own setting use it.
  const projectModel = projectSetting(useCardModels(dir));
  const saveProjectModel = (model: Model, effort: Effort) =>
    dir && setCardModel(dir, PROJECT_KEY, model, effort).catch((e) => errorToast("Could not save the project model", e));
  const answer = async (id: string, text: string) => {
    if (!dir) return;
    try {
      pushNotice(await runnerAnswer(dir, id, text));
    } catch (e) {
      errorToast("Could not send the answer", e);
      throw e;
    }
  };
  const add = async () => {
    try {
      const path = await pickFolder();
      if (!path) return;
      await addProject(path);
      await loadProjects();
      choose(path);
    } catch (e) {
      errorToast("Could not add the project", e);
    }
  };

  const hasSidebar = list.length > 0;

  return (
    <Toaster bottomOffset="2rem">
      <div className="flex h-full flex-col bg-background text-foreground">
        <SidebarProvider className="min-h-0 flex-1">
          <ResizablePanelGroup orientation="horizontal" defaultLayout={initialLayout} onLayoutChanged={(l) => localStorage.setItem(LAYOUT_KEY, JSON.stringify(l))}>
            {hasSidebar && (
              <>
                <ResizablePanel id="sidebar" defaultSize="264px" minSize="216px" maxSize="480px">
                  <ProjectList projects={list} selected={view === "all" ? null : dir} onSelect={choose} statsOpen={view === "all"} onAllStats={() => setView("all")} states={states} stats={stats} onChanged={loadProjects} />
                </ResizablePanel>
                <ResizableHandle />
              </>
            )}
            <ResizablePanel id="board" minSize="480px">
              <main className="flex h-full min-w-0 flex-col">
                <TopBar
                  project={view === "all" ? undefined : current}
                  branch={view === "all" ? null : board.branch}
                  build={view === "all" ? null : board.build}
                  state={runState}
                  setting={projectModel}
                  onSetting={saveProjectModel}
                  actionsRef={setActions}
                  inset={!hasSidebar}
                  view={view === "all" ? null : view}
                  onView={setView}
                />
                {error || board.error ? (
                  <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-4 p-4 text-center">
                    <CircleAlert aria-hidden className="size-5 text-destructive" />
                    <p className="max-w-md text-sm break-words select-text">{error ?? board.error}</p>
                    <Button variant="outline" size="sm" onClick={() => (error ? void loadProjects() : board.reload())}>
                      <RotateCw />
                      Try again
                    </Button>
                  </div>
                ) : projects && !projects.length ? (
                  <div className="flex flex-1 flex-col items-center justify-center gap-4">
                    <p className="text-sm text-muted-foreground">No projects yet</p>
                    <Button variant="outline" size="sm" onClick={() => void add()}>
                      <FolderPlus />
                      Add a project
                    </Button>
                  </div>
                ) : view === "all" ? (
                  <StatsView dir={null} />
                ) : view === "stats" && dir ? (
                  <StatsView dir={dir} />
                ) : board.loading || !projects ? (
                  <div className="flex flex-1 items-center justify-center">
                    <Spinner />
                  </div>
                ) : board.backlog === null ? (
                  <p className="flex flex-1 items-center justify-center p-4 text-sm text-muted-foreground">This project has no backlog.md</p>
                ) : (
                  <Board
                    backlog={board.backlog}
                    changelog={board.changelog}
                    apply={board.apply}
                    act={board.act}
                    dir={dir ?? ""}
                    onStopNow={() => dir && runnerStop(dir).catch((e) => errorToast("Could not stop", e))}
                    running={runState?.running}
                    actionsSlot={actions}
                    onAnswer={answer}
                    ratings={ratings}
                    onRate={setRating}
                  />
                )}
              </main>
            </ResizablePanel>
          </ResizablePanelGroup>
        </SidebarProvider>
        <StatusBar
          usage={snap?.usage ?? null}
          config={snap?.config ?? null}
          status={dir && view !== "all" ? runStatus(runState) : null}
          ratings={ratings}
          pending={dir && view !== "all" ? pending : null}
          onRate={setRating}
          onSettings={() => setSettingsOpen(true)}
        />
        {snap && <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} config={snap.config} onProjectsChanged={loadProjects} />}
      </div>
    </Toaster>
  );
}
