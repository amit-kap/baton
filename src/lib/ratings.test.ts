import { describe, expect, it } from "vitest";
import { isFailedRating, mergeRating, nextAsk, ratingKeyFor, type Ratings } from "./ratings";

describe("isFailedRating", () => {
  it("counts 1 and 2 as failed", () => {
    expect([1, 2, 3, 4, 5].map((score) => isFailedRating({ score }))).toEqual([true, true, false, false, false]);
    expect(isFailedRating({})).toBe(false);
    expect(isFailedRating(undefined)).toBe(false);
  });
});

describe("mergeRating", () => {
  it("adds to what is there", () => {
    expect(mergeRating({ score: 4, at: 1 }, { note: "fine" })).toEqual({ score: 4, note: "fine" });
    expect(mergeRating(undefined, { score: 2 })).toEqual({ score: 2 });
  });
  it("clears a score and removes an empty entry", () => {
    expect(mergeRating({ score: 4, note: "x", at: 1 }, { score: null })).toEqual({ note: "x" });
    expect(mergeRating({ score: 4, at: 1 }, { score: null })).toBeNull();
    expect(mergeRating({ note: "x", at: 1 }, { note: "" })).toBeNull();
  });
  it("a score replaces a skip", () => {
    expect(mergeRating({ skipped: true, at: 1 }, { score: 3 })).toEqual({ score: 3 });
    expect(mergeRating(undefined, { skipped: true })).toEqual({ skipped: true });
  });
  it("keeps the fixes already offered", () => {
    expect(mergeRating({ score: 5, fixOffered: ["B2"], at: 1 }, { score: 4 })).toEqual({ score: 4, fixOffered: ["B2"] });
  });
});

describe("nextAsk", () => {
  const rated: Ratings = { B9: { score: 5, at: 1 } };
  it("asks to rate an unrated item first", () => {
    expect(nextAsk({ item: "B9", fixes: ["B2"] }, {})).toEqual({ kind: "rate", item: "B9" });
  });
  it("then offers each fix once", () => {
    expect(nextAsk({ item: "B9", fixes: ["B2", "B3"] }, rated)).toEqual({ kind: "fix", item: "B9", old: "B2" });
    expect(nextAsk({ item: "B9", fixes: ["B2", "B3"] }, { B9: { score: 5, fixOffered: ["b2"], at: 1 } })).toEqual({ kind: "fix", item: "B9", old: "B3" });
    expect(nextAsk({ item: "B9", fixes: ["B2"] }, { B9: { score: 5, fixOffered: ["B2"], at: 1 } })).toBeNull();
  });
  it("asks nothing for a skipped item without fixes, or no pending item", () => {
    expect(nextAsk({ item: "B9", fixes: [] }, { B9: { skipped: true, at: 1 } })).toBeNull();
    expect(nextAsk(null, rated)).toBeNull();
  });
});

describe("ratingKeyFor", () => {
  it("finds a stored key ignoring case", () => {
    expect(ratingKeyFor({ B9: { score: 1, at: 1 } }, "b9")).toBe("B9");
    expect(ratingKeyFor({}, "b9")).toBe("b9");
  });
});
