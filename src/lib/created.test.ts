import { describe, expect, it } from "vitest";
import { cardKey, formatCreated } from "./backlog";

describe("created", () => {
  it("keys match the Rust side", () => {
    expect(cardKey({ id: "T31", raw: "- **T31** `feat` X" })).toBe("T31");
    expect(cardKey({ id: null, raw: "- add an option to ungroup " })).toBe("note:add an option to ungroup");
  });
  it("formats short and long", () => {
    const t = new Date(2026, 11, 3, 19, 8).getTime() / 1000;
    expect(formatCreated(t, false, new Date(2026, 11, 4))).toBe("3 Dec, 19:08");
    expect(formatCreated(t, false, new Date(2027, 0, 1))).toBe("3 Dec 2026, 19:08");
    expect(formatCreated(t, true)).toBe("3 December 2026, 19:08");
  });
});
