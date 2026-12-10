import { describe, expect, it } from "vitest";
import { addToInbox, parseBacklog, parseChangelog } from "./backlog";

// Worst-case data (D4): long titles, 200 items, Hebrew and mixed RTL text, emoji, missing fields, zero items.

const long = "A very long title that keeps going ".repeat(20).trim();
const url = "https://example.com/" + "x".repeat(300);
const hebrew = "לתקן את הכפתור בעמוד הבית";
const mixed = "Fix ה-sidebar ב-RTL mode עם emoji 🚀👩🏽‍💻";

const backlog = (open: string[]) => `# Stress: backlog

## Inbox
- ${hebrew}
- 🎉🎉🎉

## Open items

### ${mixed}
${open.join("\n")}
`;

describe("worst-case data", () => {
  it("parses 200 items in order", () => {
    const items = Array.from({ length: 200 }, (_, i) => `- **T${i + 1}** \`feat\` Item ${i + 1}`);
    const open = parseBacklog(backlog(items)).cards.filter((c) => c.column === "open");
    expect(open).toHaveLength(200);
    expect(open[199].id).toBe("T200");
    expect(new Set(open.map((c) => c.key)).size).toBe(200);
  });

  it("keeps long, RTL, mixed and emoji text whole", () => {
    const src = backlog([`- **T1** \`ux\` ${long}`, `- **T2** \`bug\` ${mixed}`, `- **T3** \`bug\` ${url}`]);
    const b = parseBacklog(src);
    const open = b.cards.filter((c) => c.column === "open");
    expect(open.map((c) => c.text)).toEqual([long, mixed, url]);
    expect(open.every((c) => c.group === mixed)).toBe(true);
    expect(b.cards.filter((c) => c.column === "inbox").map((c) => c.text)).toEqual([hebrew, "🎉🎉🎉"]);
  });

  it("handles items with missing fields", () => {
    const b = parseBacklog(backlog(["- **T1**", "- plain text, no id or type", "-"]));
    const open = b.cards.filter((c) => c.column === "open");
    for (const c of open) {
      expect(typeof c.text).toBe("string");
      expect(c.type === null || typeof c.type === "string").toBe(true);
    }
  });

  it("handles zero items and empty files", () => {
    expect(parseBacklog("").cards).toEqual([]);
    expect(parseBacklog(backlog([])).cards.filter((c) => c.column === "open")).toEqual([]);
    expect(parseChangelog("")).toEqual([]);
  });

  it("adds a Hebrew note with emoji to the Inbox unchanged", () => {
    const out = addToInbox(backlog([]), null, { type: "feat", title: `${hebrew} 🚀`, body: mixed, doneWhen: hebrew });
    const added = parseBacklog(out).cards.find((c) => c.column === "inbox" && c.id === "T1");
    expect(added).toMatchObject({ text: `${hebrew} 🚀`, body: `${mixed}\nDone when: ${hebrew}` });
  });
});
