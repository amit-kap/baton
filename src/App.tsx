import { useEffect, useState } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@amit-kap/glaze/components/select";
import { Toaster } from "@amit-kap/glaze/components/toast";
import { Spinner } from "@amit-kap/glaze/components/spinner";
import { Board } from "./components/Board";
import { listProjects, projectsRoot, type Project } from "./lib/api";
import { useBoard } from "./lib/useBoard";

const STORAGE_KEY = "baton.project";

export default function App() {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dir, setDir] = useState<string | null>(null);

  useEffect(() => {
    projectsRoot()
      .then(listProjects)
      .then((list) => {
        setProjects(list);
        const saved = localStorage.getItem(STORAGE_KEY);
        setDir(list.find((p) => p.path === saved)?.path ?? list[0]?.path ?? null);
      })
      .catch((e) => setError(String(e)));
  }, []);

  const choose = (path: string) => {
    localStorage.setItem(STORAGE_KEY, path);
    setDir(path);
  };

  const board = useBoard(dir);
  const items = (projects ?? []).map((p) => ({ value: p.path, label: p.name }));

  return (
    <Toaster>
      <div className="flex h-full flex-col bg-background text-foreground">
        <header data-tauri-drag-region className="flex h-12 shrink-0 items-center gap-4 pr-4 pl-20">
          {projects && (
            <Select items={items} value={dir} onValueChange={(v) => v && choose(v as string)}>
              <SelectTrigger size="sm" aria-label="Project" className="min-w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {items.map((p) => (
                  <SelectItem key={p.value} value={p.value}>
                    {p.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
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
          <Board backlog={board.backlog} changelog={board.changelog} apply={board.apply} />
        )}
      </div>
    </Toaster>
  );
}
