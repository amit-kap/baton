import type { Stamp } from "./api";
import { cardKey, type Card } from "./backlog";

/** A short signature of what a card looks like: its column and text, not where it sits in the file. */
export function cardSig(card: Card): string {
  const text = [card.column, card.raw, ...card.extra].join("\n");
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = (Math.imul(h, 33) ^ text.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

/** The stamps to write and the keys to forget, given what is stored and what the board holds now. */
export function stampChanges(
  stored: Record<string, Stamp>,
  cards: Card[],
  at: number,
  firstSeen?: (key: string) => number | undefined,
): { entries: Record<string, Stamp>; drop: string[] } {
  const entries: Record<string, Stamp> = {};
  const seen = new Set<string>();
  for (const card of cards) {
    const key = cardKey(card);
    if (key === "note:" || seen.has(key)) continue;
    seen.add(key);
    const sig = cardSig(card);
    const old = stored[key];
    if (!old) entries[key] = { sig, at: firstSeen?.(key) ?? at };
    else if (old.sig !== sig) entries[key] = { sig, at };
  }
  const drop = Object.keys(stored).filter((key) => !seen.has(key));
  return { entries, drop };
}

/** Card key to the time it last changed. */
export function updatedTimes(stored: Record<string, Stamp>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [key, stamp] of Object.entries(stored)) out[key] = stamp.at;
  return out;
}
