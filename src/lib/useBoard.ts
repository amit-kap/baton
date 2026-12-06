import { useCallback, useEffect, useRef, useState } from "react";
import { onBoardChanged, readBoard, watchProject, writeBacklog } from "./api";
import { errorToast } from "./notify";

export interface BoardState {
  backlog: string | null;
  changelog: string | null;
  branch: string | null;
  build: number | null;
  error: string | null;
  loading: boolean;
}

/**
 * One project's board files. `apply` runs an edit on the latest backlog.md
 * text and writes it; writes run one at a time, and a write whose base no
 * longer matches the disk is refused and the board reloads. Resolves true
 * when the file was written.
 */
export function useBoard(dir: string | null) {
  const [state, setState] = useState<BoardState>({ backlog: null, changelog: null, branch: null, build: null, error: null, loading: true });
  const backlog = useRef<string | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const load = useCallback(async () => {
    if (!dir) return;
    try {
      const files = await readBoard(dir);
      backlog.current = files.backlog;
      setState((s) =>
        s.backlog === files.backlog && s.changelog === files.changelog && s.branch === files.branch && s.build === files.build && !s.loading && !s.error
          ? s
          : { ...files, error: null, loading: false },
      );
    } catch (e) {
      setState({ backlog: null, changelog: null, branch: null, build: null, error: String(e), loading: false });
    }
  }, [dir]);

  useEffect(() => {
    if (!dir) return;
    setState({ backlog: null, changelog: null, branch: null, build: null, error: null, loading: true });
    backlog.current = null;
    load();
    watchProject(dir).catch((e) => console.error("watch", e));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unlisten = onBoardChanged((changed) => {
      if (changed !== dir) return;
      clearTimeout(timer);
      // A save can fire several events; read once they settle. Queued after
      // any write in progress so the board never shows a half-applied edit.
      timer = setTimeout(() => (queue.current = queue.current.then(load)), 80);
    });
    return () => {
      clearTimeout(timer);
      unlisten.then((f) => f());
    };
  }, [dir, load]);

  const apply = useCallback(
    (edit: (src: string) => string): Promise<boolean> => {
      if (!dir) return Promise.resolve(false);
      const run = queue.current.then(async (): Promise<boolean> => {
        const base = backlog.current;
        if (base === null) return false;
        let next: string;
        try {
          next = edit(base);
        } catch {
          errorToast("The card changed on disk", "Reloaded; try again.");
          await load();
          return false;
        }
        if (next === base) return false;
        try {
          await writeBacklog(dir, base, next);
          backlog.current = next;
          setState((s) => ({ ...s, backlog: next }));
          return true;
        } catch (e) {
          const conflict = String(e).includes("conflict");
          errorToast(
            conflict ? "backlog.md changed on disk" : "Could not save backlog.md",
            conflict ? "Reloaded; try again." : e,
          );
          await load();
          return false;
        }
      });
      queue.current = run;
      return run;
    },
    [dir, load],
  );

  return { ...state, apply, reload: load };
}
