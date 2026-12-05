import { useEffect, useMemo, useRef, useState } from "react";
import { cardUpdated, onRunnerChanged, recordUpdated, type Stamp } from "./api";
import type { Board } from "./backlog";
import { stampChanges, updatedTimes } from "./updated";

type Stored = Record<string, Stamp>;

/**
 * When each card of one project last changed (unix seconds by card key). Records a stamp whenever a card is new or its text or column changed.
 * A card seen for the first time starts at its created time, so nothing is stamped until those are read (`ready`).
 */
export function useCardUpdated(dir: string | null, board: Board | null, created: Record<string, number>, ready: boolean): Record<string, number> {
  // Stamps are only trusted for the project they were read for.
  const [state, setState] = useState<{ dir: string; stored: Stored } | null>(null);
  const createdRef = useRef(created);
  createdRef.current = created;
  const dirRef = useRef(dir);
  dirRef.current = dir;

  useEffect(() => {
    setState(null);
    if (!dir) return;
    let live = true;
    const load = async () => {
      try {
        const next = await cardUpdated(dir);
        if (!live || dirRef.current !== dir) return;
        setState((cur) => (cur && cur.dir === dir && JSON.stringify(cur.stored) === JSON.stringify(next) ? cur : { dir, stored: next }));
      } catch (e) {
        console.error("card updated", e);
      }
    };
    load();
    const off = onRunnerChanged(() => load());
    return () => {
      live = false;
      off.then((f) => f());
    };
  }, [dir]);

  useEffect(() => {
    if (!ready || !dir || !board || !state || state.dir !== dir) return;
    const { entries, drop } = stampChanges(state.stored, board.cards, Math.floor(Date.now() / 1000), (key) => createdRef.current[key]);
    if (!Object.keys(entries).length && !drop.length) return;
    const stored: Stored = { ...state.stored, ...entries };
    for (const key of drop) delete stored[key];
    setState({ dir, stored });
    recordUpdated(dir, entries, drop).catch((e) => console.error("record updated", e));
  }, [dir, board, state, ready]);

  return useMemo(() => (state && state.dir === dir ? updatedTimes(state.stored) : {}), [state, dir]);
}
