import { useCallback, useEffect, useState } from "react";
import { cardCreated, onBoardChanged, onRunnerChanged, recordCreated } from "./api";

export type Created = Record<string, number>;

/** When each card of one project was created (unix seconds by card key), refreshed when the board or Baton's records change. */
export function useCardCreated(dir: string | null): [Created, (entries: Created) => void, boolean] {
  const [created, setCreated] = useState<Created>({});
  // The project whose times have been read once: until then, a missing time is unknown, not new.
  const [loadedFor, setLoadedFor] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!dir) return setCreated({});
    try {
      const next = await cardCreated(dir);
      // Merge: a time remembered while this read was on its way stays.
      setCreated((cur) => {
        const merged = { ...cur, ...next };
        return JSON.stringify(cur) === JSON.stringify(merged) ? cur : merged;
      });
      setLoadedFor(dir);
    } catch (e) {
      console.error("card created", e);
    }
  }, [dir]);

  useEffect(() => {
    setCreated({});
    setLoadedFor(null);
    load();
    const a = onRunnerChanged(() => load());
    const b = onBoardChanged((d) => d === dir && load());
    return () => {
      a.then((f) => f());
      b.then((f) => f());
    };
  }, [load, dir]);

  /** Record times now, shown at once; the first time for a key wins. */
  const remember = useCallback(
    (entries: Created) => {
      if (!dir) return;
      setCreated((cur) => ({ ...entries, ...cur }));
      recordCreated(dir, entries).catch((e) => console.error("record created", e));
    },
    [dir],
  );

  return [created, remember, !!dir && loadedFor === dir];
}
