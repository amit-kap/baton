import { useCallback, useEffect, useRef, useState } from "react";
import { onRunnerChanged, runnerSnapshot, type Snapshot } from "./api";

/** The runner's state for every project, refreshed on each change it reports. */
export function useRunner(paths: string[]) {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const key = paths.join("\n");
  const pending = useRef(false);

  const load = useCallback(async () => {
    // With no projects there is still usage and settings to show.
    setSnap(await runnerSnapshot(key ? key.split("\n") : []));
  }, [key]);

  useEffect(() => {
    load();
    const unlisten = onRunnerChanged(() => {
      // Phase updates can come fast; read at most every 150 ms.
      if (pending.current) return;
      pending.current = true;
      setTimeout(() => {
        pending.current = false;
        load();
      }, 150);
    });
    // Waits and "as of" times move with the clock.
    const tick = setInterval(load, 30_000);
    return () => {
      unlisten.then((f) => f());
      clearInterval(tick);
    };
  }, [load]);

  return { snap, reload: load };
}
