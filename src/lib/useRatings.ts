import { useCallback, useEffect, useRef, useState } from "react";
import { getRatings, onRunnerChanged, pendingRating, setRatingApi } from "./api";
import { errorToast } from "./notify";
import { mergeRating, ratingKeyFor, type PendingRating, type RatingPatch, type Ratings } from "./ratings";

export { isFailedRating } from "./ratings";

/**
 * The ratings of one project's Done items, and the run to ask about next.
 * Refreshed when the runner or a rating changes and when the window gets focus.
 * `setRating(key, patch)` changes part of a rating; `null` removes it.
 */
export function useRatings(dir: string | null) {
  const [ratings, setRatings] = useState<Ratings>({});
  const [pending, setPending] = useState<PendingRating | null>(null);
  // The latest ratings, so two changes in a row build on each other.
  const latest = useRef<Ratings>({});

  const load = useCallback(async () => {
    if (!dir) {
      latest.current = {};
      setRatings({});
      setPending(null);
      return;
    }
    try {
      const [r, p] = await Promise.all([getRatings(dir), pendingRating(dir)]);
      if (JSON.stringify(r) !== JSON.stringify(latest.current)) {
        latest.current = r;
        setRatings(r);
      }
      setPending((cur) => (JSON.stringify(cur) === JSON.stringify(p) ? cur : p));
    } catch (e) {
      console.error("ratings", e);
    }
  }, [dir]);

  useEffect(() => {
    latest.current = {};
    setRatings({});
    setPending(null);
    load();
    const unlisten = onRunnerChanged(() => load());
    window.addEventListener("focus", load);
    return () => {
      unlisten.then((f) => f());
      window.removeEventListener("focus", load);
    };
  }, [load]);

  const setRating = useCallback(
    async (key: string, patch: RatingPatch | null) => {
      if (!dir) return;
      const k = ratingKeyFor(latest.current, key);
      const next = patch === null ? null : mergeRating(latest.current[k], patch);
      const copy = { ...latest.current };
      if (next) copy[k] = { ...next, at: Math.floor(Date.now() / 1000) };
      else delete copy[k];
      latest.current = copy;
      setRatings(copy);
      try {
        await setRatingApi(dir, k, next);
      } catch (e) {
        errorToast("Could not save the rating", e);
      }
      await load();
    },
    [dir, load],
  );

  return { ratings, setRating, pending };
}
