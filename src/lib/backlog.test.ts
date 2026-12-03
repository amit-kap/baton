import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { addToInbox, editCard, moveCard, parseBacklog, parseChangelog, type ColumnId } from "./backlog";

// Copies of real files, read only. Tests never write to disk.
const duet = readFileSync(new URL("../../fixtures/projects/duet/backlog.md", import.meta.url), "utf8");
const duetLog = readFileSync(new URL("../../fixtures/projects/duet/changelog.md", import.meta.url), "utf8");
const baton = readFileSync(new URL("../../fixtures/projects/baton/backlog.md", import.meta.url), "utf8");

const cards = (src: string, column?: ColumnId) => parseBacklog(src).cards.filter((c) => !column || c.column === column);
const byId = (src: string, id: string) => cards(src).find((c) => c.id === id)!;
const byText = (src: string, part: string) => cards(src).find((c) => c.raw.includes(part))!;

/** Every line of `a` that is not in `changed` appears in `b`, in the same order. */
function keepsOrder(a: string, b: string, changed: string[]) {
  const rest = (s: string) => s.split("\n").filter((l) => l.trim() && !changed.includes(l));
  expect(rest(b)).toEqual(rest(a));
}

describe("parse", () => {
  it("finds Duet's cards by section and group", () => {
    const open = cards(duet, "open");
    expect(open.map((c) => c.id)).toEqual(["U22", "U23", "U24", "U25", "C25", "C27", "C28", "C29", "S15", "S18", "Q8"]);
    expect(byId(duet, "C28")).toMatchObject({ group: "Canvas", type: "feat", checked: false });
    expect(byId(duet, "C28").text.startsWith("A line primitive")).toBe(true);
    expect(cards(duet, "inbox")).toHaveLength(5);
    expect(cards(duet, "wip")).toHaveLength(0);
  });

  it("ignores Parked, Milestones, Rules and prose", () => {
    const all = cards(duet);
    expect(all.some((c) => c.id?.startsWith("L1"))).toBe(false);
    expect(all.some((c) => c.raw.includes("Line height Auto"))).toBe(false);
    expect(all.some((c) => c.raw.includes("**Open items**"))).toBe(false);
  });

  it("reads Baton's own backlog", () => {
    expect(cards(baton, "open").map((c) => c.id)).toEqual(["B1", "B2", "R1", "R2", "R3", "U1"]);
    expect(byId(baton, "R1").group).toBe("Runner (v0.2)");
    expect(cards(baton, "inbox")).toHaveLength(0);
  });

  it("reads the latest changelog lines, skipping the code fence", () => {
    const done = parseChangelog(duetLog, 3);
    expect(done.map((d) => d.id)).toEqual(["Q9", "Q10", "C30"]);
    expect(done[0].type).toBe("bug");
  });
});

describe("edits keep the format", () => {
  it("adds to an Inbox that has prose and items, after the last item", () => {
    const out = addToInbox(duet, "a new note");
    const inbox = cards(out, "inbox");
    expect(inbox).toHaveLength(6);
    expect(inbox[5].raw).toBe("- a new note");
    expect(out.replace("- a new note\n", "")).toBe(duet);
  });

  it("adds to an empty Inbox without a blank line, like the file", () => {
    const out = addToInbox(baton, "first idea");
    expect(out).toContain("## Inbox\n- first idea\n\n## Open items");
    expect(out.replace("- first idea\n", "")).toBe(baton);
  });

  it("edits only the text, keeping bullet, checkbox, ID and type", () => {
    const c = byId(duet, "S15");
    const out = editCard(duet, c, "Home: sort files three ways.\n(Amit)");
    expect(byId(out, "S15").raw).toBe("- [ ] **S15** `feat` Home: sort files three ways. (Amit)");
    keepsOrder(duet, out, [c.raw, byId(out, "S15").raw]);
  });

  it("moves Open → WIP, creating In progress before Parked, and back", () => {
    const c = byId(duet, "C28");
    const out = moveCard(duet, c, { column: "wip" });
    expect(cards(out, "wip").map((x) => x.id)).toEqual(["C28"]);
    expect(out).toContain("\n## In progress\n\n" + c.raw + "\n\n## Parked\n");
    keepsOrder(duet, out, [c.raw, "## In progress"]);
    const back = moveCard(out, byId(out, "C28"), { column: "open", before: byId(out, "C29") });
    expect(back).toBe(duet.replace("## Parked", "## In progress\n\n## Parked"));
  });

  it("moves within a column before another card", () => {
    const out = moveCard(duet, byId(duet, "C29"), { column: "open", before: byId(duet, "C25") });
    expect(cards(out, "open").map((c) => c.id).slice(4, 8)).toEqual(["C29", "C25", "C27", "C28"]);
    keepsOrder(duet, out, [byId(duet, "C29").raw]);
  });

  it("moves into an empty group", () => {
    const c = byId(duet, "Q8");
    const out = moveCard(duet, c, { column: "open", group: "Text" });
    expect(byId(out, "Q8").group).toBe("Text");
    expect(out).toContain("### Text\n\n" + c.raw + "\n\n\n### Test reliability\n\n### Agent");
  });

  it("moves an Inbox note to Open and the whole file comes back on the reverse move", () => {
    const note = byText(duet, "ungroup a frame");
    const out = moveCard(duet, note, { column: "open", group: "Canvas" });
    expect(cards(out, "inbox")).toHaveLength(4);
    const moved = byText(out, "ungroup a frame");
    expect(moved.group).toBe("Canvas");
    const back = moveCard(out, moved, { column: "inbox", before: byText(out, "clipboard preview") });
    expect(back).toBe(duet);
  });

  it("moves to Needs input on Baton's backlog, appending the section at the end of Open's neighbours", () => {
    const out = moveCard(baton, byId(baton, "R1"), { column: "needs" });
    expect(out).toContain("## Needs input\n- [ ] **R1**");
    expect(out.indexOf("## Needs input")).toBeLessThan(out.indexOf("## Parked"));
    expect(out.endsWith("\n")).toBe(true);
  });

  it("dropping a card where it already is changes nothing", () => {
    const c = byId(duet, "C29");
    expect(moveCard(duet, c, { column: "open", group: "Canvas" })).toBe(duet);
    expect(moveCard(duet, c, { column: "open", before: c })).toBe(duet);
  });

  it("keeps CRLF line endings", () => {
    const crlf = baton.replace(/\n/g, "\r\n");
    const out = addToInbox(crlf, "x");
    expect(out).toContain("## Inbox\r\n- x\r\n");
    expect(out.replace(/\r\n/g, "\n")).toBe(addToInbox(baton, "x"));
  });

  it("refuses a stale card", () => {
    const c = byId(duet, "S15");
    const changed = duet.replace("Home: sort", "Home: order");
    expect(() => editCard(changed, c, "y")).toThrow();
  });

  it("a section missing at the end of the file is appended with a final newline", () => {
    const src = "# B\n\n## Open items\n- [ ] **A1** `feat` one\n";
    const out = moveCard(src, byId(src, "A1"), { column: "needs" });
    expect(out).toBe("# B\n\n## Open items\n\n## Needs input\n- [ ] **A1** `feat` one\n");
  });

  it("carries indented continuation lines with the card", () => {
    const src = "## Open items\n\n- [ ] **A1** `feat` one\n  - step a\n  - step b\n- [ ] **A2** `bug` two\n";
    const a1 = byId(src, "A1");
    expect(a1.span).toBe(3);
    const out = moveCard(src, a1, { column: "open" });
    expect(out).toBe("## Open items\n\n- [ ] **A2** `bug` two\n- [ ] **A1** `feat` one\n  - step a\n  - step b\n");
  });
});
