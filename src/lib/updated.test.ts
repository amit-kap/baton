import { describe, expect, it } from "vitest";
import type { Card } from "./backlog";
import { cardSig, stampChanges, updatedTimes } from "./updated";

function card(over: Partial<Card> = {}): Card {
  return {
    key: "k", column: "open", group: null, line: 1, span: 1, raw: "- C1 Do it", checked: null,
    id: "C1", type: null, text: "Do it", textStart: 5, extra: [], ...over,
  } as Card;
}

describe("cardSig", () => {
  it("ignores position, follows column and text", () => {
    const a = cardSig(card());
    expect(cardSig(card({ line: 9, key: "z" }))).toBe(a);
    expect(cardSig(card({ column: "wip" }))).not.toBe(a);
    expect(cardSig(card({ raw: "- C1 Do it now" }))).not.toBe(a);
    expect(cardSig(card({ extra: ["  more"] }))).not.toBe(a);
  });
});

describe("stampChanges", () => {
  it("stamps a new card with now", () => {
    expect(stampChanges({}, [card()], 100).entries).toEqual({ C1: { sig: cardSig(card()), at: 100 } });
  });
  it("skips unchanged cards, also after a reorder", () => {
    const stored = { C1: { sig: cardSig(card()), at: 5 } };
    expect(stampChanges(stored, [card({ line: 7 })], 100)).toEqual({ entries: {}, drop: [] });
  });
  it("restamps a text edit and a column move", () => {
    const stored = { C1: { sig: cardSig(card()), at: 5 } };
    expect(stampChanges(stored, [card({ raw: "- C1 Other" })], 100).entries.C1.at).toBe(100);
    expect(stampChanges(stored, [card({ column: "wip" })], 100).entries.C1.at).toBe(100);
  });
  it("first card wins on duplicate keys", () => {
    const r = stampChanges({}, [card(), card({ raw: "- C1 Dup" })], 1);
    expect(r.entries.C1.sig).toBe(cardSig(card()));
  });
  it("drops keys that left the board", () => {
    expect(stampChanges({ C9: { sig: "x", at: 1 } }, [], 1).drop).toEqual(["C9"]);
  });
  it("uses firstSeen only for never-seen keys", () => {
    const stored = { C1: { sig: "old", at: 5 } };
    const c2 = card({ id: "C2", raw: "- C2 B" });
    const r = stampChanges(stored, [card(), c2], 100, () => 42);
    expect(r.entries.C1.at).toBe(100);
    expect(r.entries.C2.at).toBe(42);
  });
  it("skips an empty note", () => {
    expect(stampChanges({}, [card({ id: null, raw: "- " })], 1).entries).toEqual({});
  });
});

describe("updatedTimes", () => {
  it("maps key to time", () => expect(updatedTimes({ C1: { sig: "a", at: 3 } })).toEqual({ C1: 3 }));
});
