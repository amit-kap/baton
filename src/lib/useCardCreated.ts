import { useCallback, useEffect, useState } from "react";
import { cardCreated, onBoardChanged, onRunnerChanged, recordCreated } from "./api";

export type Created = Record<string, number>;

/** When each card of one project was created (unix seconds by card key), refreshed when the board or Baton's records change. */
export function useCardCreated(dir: string | null): [Created, (entries: Created) => void] {
  const [created, setCreated] = useState<Created>({});

  const load = useCallback(async () => {
    if (!dir) return setCreated({});
    try {
      const next = await cardCreated(dir);
      setCreated((cur) => (JSON.stringify(cur) === JSON.stringify(next) ? cur : next));
    } catch (e) {
      console.error("card created", e);
    }
  }, [dir]);

  useEffect(() => {
    setCreated({});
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

  return [created, remember];
}
