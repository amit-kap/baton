import { describe, expect, it } from "vitest";
import { DASH, causeLabel, fmtCost, fmtDuration, fmtPct, fmtRate, howLabel, phaseLabel, shareOfTotal, shares, weekLabel } from "./stats";
import { isUp, proposalSentence, ruleLine, type Proposal } from "./proposals";
import { labelIndexes, linePaths, nearestIndex, niceMax, ticks, xAt, yAt } from "./chart";

describe("formatters", () => {
  it("shows an en dash for what is not known", () => {
    expect([fmtPct(null), fmtRate(null), fmtCost(null), fmtDuration(null)]).toEqual([DASH, DASH, DASH, DASH]);
  });
  it("prints numbers with their unit", () => {
    expect(fmtPct(2 / 3)).toBe("67%");
    expect(fmtPct(0)).toBe("0%");
    expect(fmtRate(4.25)).toBe("4.3");
    expect(fmtRate(0)).toBe("0.0");
    expect(fmtCost(0.4)).toBe("$0.40");
  });
  it("prints durations in the largest two units", () => {
    expect(fmtDuration(0)).toBe("<1 s");
    expect(fmtDuration(45)).toBe("45 s");
    expect(fmtDuration(720)).toBe("12 min");
    expect(fmtDuration(7800)).toBe("2 h 10 min");
    expect(fmtDuration(7200)).toBe("2 h");
    expect(fmtDuration(97200)).toBe("1 d 3 h");
    expect(fmtDuration(86400)).toBe("1 d");
  });
  it("names weeks by their Monday in UTC", () => {
    expect(weekLabel(1_796_601_600)).toBe("7 Dec");
  });
  it("uses plain words for causes, resolutions and phases", () => {
    expect(causeLabel("verify_failed")).toBe("Verify failed");
    expect(causeLabel("something_new")).toBe("Something new");
    expect(howLabel("answered_in_app")).toBe("answered in Baton");
    expect(howLabel("obsolete")).toBe("dropped");
    expect(howLabel("removed_by_hand")).toBe("removed");
    expect(phaseLabel("bookkeeping")).toBe("Bookkeeping");
  });
  it("turns values into shares", () => {
    expect(shares([5, 10, 0])).toEqual([0.5, 1, 0]);
    expect(shares([0, 0])).toEqual([0, 0]);
    expect(shareOfTotal([1, 3])).toEqual([0.25, 0.75]);
    expect(shareOfTotal([])).toEqual([]);
  });
});

describe("chart maths", () => {
  it("rounds an axis top up to 1, 2, 5 or 10 times a power of ten", () => {
    expect([niceMax(0), niceMax(0.7), niceMax(1.2), niceMax(4.2), niceMax(5.1), niceMax(23)]).toEqual([1, 1, 2, 5, 10, 50]);
  });
  it("lists evenly spaced ticks from zero", () => {
    expect(ticks(10, 4)).toEqual([0, 2.5, 5, 7.5, 10]);
  });
  it("spreads points and flips y", () => {
    expect([xAt(0, 3, 10, 30), xAt(1, 3, 10, 30), xAt(2, 3, 10, 30), xAt(0, 1, 10, 30)]).toEqual([10, 20, 30, 20]);
    expect([yAt(0, 10, 100, 0), yAt(5, 10, 100, 0), yAt(10, 10, 100, 0), yAt(20, 10, 100, 0)]).toEqual([100, 50, 0, 0]);
  });
  it("leaves a gap for a missing value and no path for a lone point", () => {
    const pts = [
      { x: 0, y: 10 },
      { x: 10, y: 20 },
      { x: 20, y: null },
      { x: 30, y: 5 },
      { x: 40, y: null },
      { x: 50, y: 1 },
      { x: 60, y: 2 },
    ];
    expect(linePaths(pts)).toEqual(["M0 10 L10 20", "M50 1 L60 2"]);
    expect(linePaths([])).toEqual([]);
  });
  it("finds the nearest point to the pointer", () => {
    expect(nearestIndex([10, 20, 30], 26)).toBe(2);
    expect(nearestIndex([10, 20, 30], -5)).toBe(0);
    expect(nearestIndex([], 5)).toBe(-1);
  });
  it("thins labels but keeps the first and the last", () => {
    expect(labelIndexes(5, 8)).toEqual([0, 1, 2, 3, 4]);
    const many = labelIndexes(20, 6);
    expect(many[0]).toBe(0);
    expect(many[many.length - 1]).toBe(19);
    expect(many.length).toBeLessThanOrEqual(7);
    expect(labelIndexes(0, 4)).toEqual([]);
  });
});

describe("proposal words", () => {
  const up: Proposal = { project: "duet", itemType: "bug", from: "haiku", to: "sonnet", runs: 9, failed: 4, avgRating: null, key: "bug:haiku" };
  const down: Proposal = { project: "baton", itemType: "feat", from: "opus", to: "sonnet", runs: 6, failed: 0, avgRating: 4.5, key: "feat:opus" };
  it("says what happened and what to do", () => {
    expect(proposalSentence(up)).toBe("Duet `bug` on Haiku: 4 of 9 failed \u2192 use Sonnet");
    expect(proposalSentence(down)).toBe("Baton `feat` on Opus: 6 of 6 passed, rated 4.5 \u2192 try Sonnet");
    expect([isUp(up), isUp(down)]).toEqual([true, false]);
  });
  it("writes one prompt line per rule", () => {
    expect(ruleLine({ itemType: "bug", from: "haiku", to: "sonnet", runs: 9, failed: 4, at: 1 })).toBe(
      "This project's results: for `bug` items use sonnet, not haiku (4 of 9 runs on haiku failed).",
    );
  });
});
