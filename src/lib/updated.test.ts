import { describe, expect, it } from "vitest";
import type { Card } from "./backlog";
import { cardSig, stampChanges, updatedTimes } from "./updated";

function card(over: Partial<Card> = {}): Card {
  return {
    key: "k", column: "open", group: null, line: 1, span: 1, raw: "- **T1** Do it",
    id: "T1", type: null, text: "Do it", textStart: 5, extra: [], ...over,
  } as Card;
}

describe("cardSig", () => {
  it("ignores position, follows column and text", () => {
    const a = cardSig(card());
    expect(cardSig(card({ line: 9, key: "z" }))).toBe(a);
    expect(cardSig(card({ column: "parked" }))).not.toBe(a);
    expect(cardSig(card({ raw: "- T1 Do it now" }))).not.toBe(a);
    expect(cardSig(card({ extra: ["  more"] }))).not.toBe(a);
  });
});

describe("stampChanges", () => {
  it("stamps a new card with now", () => {
    expect(stampChanges({}, [card()], 100).entries).toEqual({ T1: { sig: cardSig(card()), at: 100 } });
  });
  it("skips unchanged cards, also after a reorder", () => {
    const stored = { T1: { sig: cardSig(card()), at: 5 } };
    expect(stampChanges(stored, [card({ line: 7 })], 100)).toEqual({ entries: {}, drop: [] });
  });
  it("restamps a text edit and a column move", () => {
    const stored = { T1: { sig: cardSig(card()), at: 5 } };
    expect(stampChanges(stored, [card({ raw: "- T1 Other" })], 100).entries.T1.at).toBe(100);
    expect(stampChanges(stored, [card({ column: "parked" })], 100).entries.T1.at).toBe(100);
  });
  it("first card wins on duplicate keys", () => {
    const r = stampChanges({}, [card(), card({ raw: "- T1 Dup" })], 1);
    expect(r.entries.T1.sig).toBe(cardSig(card()));
  });
  it("drops keys that left the board", () => {
    expect(stampChanges({ T9: { sig: "x", at: 1 } }, [], 1).drop).toEqual(["T9"]);
  });
  it("uses firstSeen only for never-seen keys", () => {
    const stored = { T1: { sig: "old", at: 5 } };
    const c2 = card({ id: "T2", raw: "- T2 B" });
    const r = stampChanges(stored, [card(), c2], 100, () => 42);
    expect(r.entries.T1.at).toBe(100);
    expect(r.entries.T2.at).toBe(42);
  });
  it("skips an empty note", () => {
    expect(stampChanges({}, [card({ id: null, raw: "- " })], 1).entries).toEqual({});
  });
});

describe("updatedTimes", () => {
  it("maps key to time", () => expect(updatedTimes({ T1: { sig: "a", at: 3 } })).toEqual({ T1: 3 }));
});
