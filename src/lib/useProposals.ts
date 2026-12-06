import { useCallback, useEffect, useRef, useState } from "react";
import { modelProposals, onRunnerChanged } from "./api";
import type { Proposal } from "./proposals";

/**
 * The model proposals for one project (`dir`) or all projects (`null`). Refetched when the
 * runner changes and when the window gets focus; a failed fetch keeps the old list.
 */
export function useProposals(dir: string | null) {
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const p = await modelProposals(dir);
      if (mine === seq.current) setProposals((cur) => (JSON.stringify(cur) === JSON.stringify(p) ? cur : p));
    } catch {
      // Suggestions are a bonus: the rest of the view does not depend on them.
    }
  }, [dir]);

  useEffect(() => {
    setProposals([]);
    void load();
    let timer: ReturnType<typeof setTimeout> | undefined;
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

  return { proposals, setProposals, reload: load };
}
