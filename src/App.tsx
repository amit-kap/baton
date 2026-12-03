import { useCallback, useEffect, useState } from "react";
import { SidebarProvider } from "@amit-kap/glaze/components/sidebar";
import { Toaster } from "@amit-kap/glaze/components/toast";
import { Spinner } from "@amit-kap/glaze/components/spinner";
import { Board } from "./components/Board";
import { ProjectList } from "./components/ProjectList";
import { RunControls } from "./components/RunControls";
import { UsagePanel } from "./components/UsagePanel";
import { listProjects, onBoardChanged, projectsRoot, runnerAnswer, type Project, type ProjectState } from "./lib/api";
import { useRunner } from "./lib/useRunner";
import { toast } from "@amit-kap/glaze/components/toast";
import { useBoard } from "./lib/useBoard";

const STORAGE_KEY = "baton.project";

export default function App() {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dir, setDir] = useState<string | null>(null);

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
  const answer = async (id: string, text: string) => {
    if (!dir) return;
    try {
      await runnerAnswer(dir, id, text);
    } catch (e) {
      toast.add({ title: "Could not send the answer", description: String(e) });
      throw e;
    }
  };

  return (
    <Toaster>
      <SidebarProvider className="h-full min-h-0">
        <div className="flex h-full w-full bg-background text-foreground">
          {projects && projects.length > 0 && (
            <ProjectList
              projects={projects}
              selected={dir}
              onSelect={choose}
              states={states}
              footer={snap && <UsagePanel usage={snap.usage} config={snap.config} />}
            />
          )}
          <main className="flex min-w-0 flex-1 flex-col">
            <header data-tauri-drag-region className="flex h-12 shrink-0 items-center gap-4 px-4">
              {current && <h1 className="pointer-events-none shrink-0 text-sm font-medium">{current.name}</h1>}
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
                liveId={runState?.current?.itemId ?? null}
                onAnswer={answer}
              />
            )}
          </main>
        </div>
      </SidebarProvider>
    </Toaster>
  );
}
