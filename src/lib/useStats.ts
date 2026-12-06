import { useCallback, useEffect, useRef, useState } from "react";
import { onRunnerChanged, stats as loadStats } from "./api";
import type { Stats, StatsRange } from "./stats";

/**
 * The Stats numbers for one project (`dir`) or all projects (`null`) over a range.
 * Refetched when the runner changes and when the window gets focus; the old numbers stay
 * on screen while a refetch runs.
 */
export function useStats(dir: string | null, range: StatsRange) {
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const s = await loadStats(dir, range);
      if (mine !== seq.current) return;
      setError(null);
      setStats((cur) => (JSON.stringify(cur) === JSON.stringify(s) ? cur : s));
    } catch (e) {
      if (mine === seq.current) setError(String(e));
    }
  }, [dir, range]);

  useEffect(() => {
    setStats(null);
    void load();
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A run emits several changes in a row: one refetch is enough.
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void load(), 500);
    };
    const unlisten = onRunnerChanged(soon);
    const focus = () => void load();
    window.addEventListener("focus", focus);
    return () => {
      seq.current++;
      clearTimeout(timer);
      window.removeEventListener("focus", focus);
      unlisten.then((f) => f(), () => undefined);
    };
  }, [load]);

  return { stats, error, reload: load };
}
