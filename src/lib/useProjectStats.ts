import { useEffect, useRef, useState } from "react";
import { onBoardChanged, onRunnerChanged, readBoard, type Project } from "./api";
import { parseBacklog, waiting } from "./backlog";

export interface ProjectStats {
  inbox: number;
  open: number;
  wip: number;
  needs: number;
}

const ZERO: ProjectStats = { inbox: 0, open: 0, wip: 0, needs: 0 };
const THROTTLE_MS = 2000;

const same = (a: ProjectStats, b: ProjectStats) => a.inbox === b.inbox && a.open === b.open && a.wip === b.wip && a.needs === b.needs;

async function count(path: string): Promise<ProjectStats> {
  const board = await readBoard(path);
  if (board.backlog === null) return ZERO;
  const out = { ...ZERO };
  for (const c of parseBacklog(board.backlog).cards) {
    if (c.column === "inbox") out.inbox += 1;
    else if (c.column === "open") out[waiting(c) ? "needs" : "open"] += 1;
  }
  return out;
}

/** Card counts per column for every project, keyed by path. Failed reads keep the old numbers. */
export function useProjectStats(projects: Project[]): Record<string, ProjectStats> {
  const [stats, setStats] = useState<Record<string, ProjectStats>>({});
  const paths = projects.map((p) => p.path);
  const key = paths.join("\n");
  const refresh = useRef<() => void>(() => undefined);

  useEffect(() => {
    let alive = true;
    const list = key ? key.split("\n") : [];
    const run = async () => {
      const results = await Promise.all(list.map((path) => count(path).then((s) => [path, s] as const, () => null)));
      if (!alive) return;
      setStats((prev) => {
        const next: Record<string, ProjectStats> = {};
        let changed = Object.keys(prev).length !== list.length;
        for (const [i, path] of list.entries()) {
          const fresh = results[i]?.[1];
          const old = prev[path];
          const value = fresh ?? old ?? ZERO;
          next[path] = old && same(old, value) ? old : value;
          if (next[path] !== old) changed = true;
        }
        return changed ? next : prev;
      });
    };
    refresh.current = () => void run();
    void run();
    return () => {
      alive = false;
    };
  }, [key]);

  useEffect(() => {
    let last = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const throttled = () => {
      const wait = last + THROTTLE_MS - Date.now();
      if (wait <= 0) {
        last = Date.now();
        refresh.current();
      } else if (timer === undefined) {
        timer = setTimeout(() => {
          timer = undefined;
          last = Date.now();
          refresh.current();
        }, wait);
      }
    };
    const now = () => refresh.current();
    const unlisten = [onBoardChanged(now), onRunnerChanged(throttled)];
    window.addEventListener("focus", now);
    return () => {
      window.removeEventListener("focus", now);
      if (timer !== undefined) clearTimeout(timer);
      for (const u of unlisten) u.then((f) => f(), () => undefined);
    };
  }, []);

  return stats;
}
