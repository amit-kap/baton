import { describe, expect, it } from "vitest";
import { ago, agoLong, elapsed } from "./time";

const NOW = 1_800_000_000;

describe("ago", () => {
  it("counts in the largest whole unit", () => {
    expect(ago(NOW - 20, NOW)).toBe("now");
    expect(ago(NOW - 60 * 5, NOW)).toBe("5m");
    expect(ago(NOW - 3600 * 3, NOW)).toBe("3h");
    expect(ago(NOW - 86400 * 2, NOW)).toBe("2d");
    expect(ago(NOW - 86400 * 21, NOW)).toBe("3w");
    expect(ago(NOW - 86400 * 70, NOW)).toBe("2mo");
    expect(ago(NOW - 86400 * 800, NOW)).toBe("2y");
  });
  it("never goes negative for a time in the future", () => {
    expect(ago(NOW + 500, NOW)).toBe("now");
  });
});

describe("agoLong", () => {
  it("writes the unit out, singular or plural", () => {
    expect(agoLong(NOW - 10, NOW)).toBe("just now");
    expect(agoLong(NOW - 60, NOW)).toBe("1 minute ago");
    expect(agoLong(NOW - 3600 * 3, NOW)).toBe("3 hours ago");
  });
});

describe("elapsed", () => {
  it("shows minutes, then hours and minutes", () => {
    expect(elapsed(NOW - 30, NOW)).toBe("<1 min");
    expect(elapsed(NOW - 60 * 12, NOW)).toBe("12 min");
    expect(elapsed(NOW - 60 * 65, NOW)).toBe("1 h 5 min");
  });
});
