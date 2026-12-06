/** Ratings of Done items: the stored shapes and the small rules around them. Stored by the app, one file per project. */

export interface Rating {
  /** 1 (bad) to 5 (good). */
  score?: number;
  note?: string;
  tag?: string;
  /** Amit chose not to rate it. */
  skipped?: boolean;
  /** Earlier items this one fixes that Amit was already asked about. */
  fixOffered?: string[];
  /** Unix seconds. */
  at: number;
}

/** By rating key: the item ID, `commit:<hash>` or `line:<hash>`. */
export type Ratings = Record<string, Rating>;

/** What is sent to the store; `at` is set there. */
export interface RatingInput {
  score?: number;
  note?: string;
  tag?: string;
  skipped?: boolean;
  fixOffered?: string[];
}

/** The finished run to ask about next, and the earlier items it says it fixes. */
export interface PendingRating {
  item: string;
  fixes: string[];
}

/** A change to one rating: `score: null` clears the score. */
export type RatingPatch = Omit<RatingInput, "score"> & { score?: number | null };

/** The scale: 1 is bad, 5 is good. */
export const SCORES = [1, 2, 3, 4, 5] as const;

/** Why a result was poor; one per item. */
export const RATING_TAGS = ["missed the point", "wrong look", "broke something", "too much changed", "should not have been done"] as const;

/** 1 and 2 count as failed. */
export const isFailedRating = (r: Pick<Rating, "score"> | null | undefined): boolean => r?.score === 1 || r?.score === 2;

/** The stored key for an item ID, ignoring case; the ID itself when nothing is stored. */
export function ratingKeyFor(ratings: Ratings, id: string): string {
  return Object.keys(ratings).find((k) => k.toLowerCase() === id.toLowerCase()) ?? id;
}

/** A rating with `patch` applied; null when nothing is left, which removes the entry. */
export function mergeRating(cur: Rating | undefined, patch: RatingPatch): RatingInput | null {
  const next: RatingInput = {
    score: cur?.score,
    note: cur?.note,
    tag: cur?.tag,
    skipped: cur?.skipped,
    fixOffered: cur?.fixOffered,
    ...Object.fromEntries(Object.entries(patch).filter(([k]) => k !== "score")),
  };
  if (patch.score !== undefined) next.score = patch.score ?? undefined;
  // A score is an answer: the item is no longer merely skipped.
  if (next.score !== undefined && patch.skipped === undefined) next.skipped = undefined;
  const out = Object.fromEntries(Object.entries(next).filter(([, v]) => v !== undefined && v !== "" && v !== false && !(Array.isArray(v) && v.length === 0)));
  return Object.keys(out).length ? (out as RatingInput) : null;
}

/** What the status bar asks next: rate the item, or offer to lower an earlier one it fixes. */
export type Ask = { kind: "rate"; item: string } | { kind: "fix"; item: string; old: string };

export function nextAsk(pending: PendingRating | null, ratings: Ratings): Ask | null {
  if (!pending) return null;
  const key = ratingKeyFor(ratings, pending.item);
  if (!ratings[key]) return { kind: "rate", item: pending.item };
  const old = pending.fixes.find((f) => !(ratings[key].fixOffered ?? []).some((o) => o.toLowerCase() === f.toLowerCase()));
  return old ? { kind: "fix", item: pending.item, old } : null;
}
