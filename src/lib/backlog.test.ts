import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  addToInbox,
  deleteCard,
  doneStats,
  editCard,
  idInUse,
  isId,
  itemLines,
  moveCard,
  nextId,
  parseBacklog,
  parseChangelog,
  parseSuggestions,
  parseTriage,
  repairSetting,
  saveCard,
  setType,
  projectSetting,
  settingFor,
  settingLabel,
  suggestPrompt,
  MODEL_RULE,
  TYPES,
  unsetCards,
  triageCard,
  triagePrompt,
  waiting,
  type ColumnId,
  type NewItem,
} from "./backlog";
import type { AcceptedRule } from "./proposals";

// Copies of the real files of the eight projects in Develop/, read only. Tests never write to disk.
const PROJECTS = ["backgrounds-lab", "baton", "doctors-template-website", "duet", "glaze", "monocle", "personal-website", "record-player"];
const read = (name: string, file: string) => readFileSync(new URL(`../../fixtures/develop/${name}/${file}`, import.meta.url), "utf8");
const backlogOf = (name: string) => read(name, "backlog.md");
const logOf = (name: string) => read(name, "changelog.md");

const doctors = backlogOf("doctors-template-website");
const doctorsLog = logOf("doctors-template-website");
const records = backlogOf("record-player");
const recordsLog = logOf("record-player");
const baton = backlogOf("baton");
const batonLog = logOf("baton");
const duet = backlogOf("duet");
const glaze = backlogOf("glaze");
const glazeLog = logOf("glaze");

const cards = (src: string, column?: ColumnId) => parseBacklog(src).cards.filter((c) => !column || c.column === column);
const byId = (src: string, id: string) => cards(src).find((c) => c.id === id)!;
const ids = (src: string, column: ColumnId) => cards(src, column).map((c) => c.id);

/** Every line of `a` that is not in `changed` appears in `b`, in the same order. */
function keepsOrder(a: string, b: string, changed: string[]) {
  const rest = (s: string) => s.split("\n").filter((l) => l.trim() && !changed.includes(l));
  expect(rest(b)).toEqual(rest(a));
}

const ITEM_LINE = /^- \*\*T\d+\*\* `(bug|feat|ux|chore)` \S.*$/;

/** The rules of Develop/AGENTS.md section 4 that `check.mjs` enforces on backlog.md. Empty when the file is in layout. */
function layoutGaps(src: string, whole = true): string[] {
  const gaps: string[] = [];
  const L = src.split("\n");
  if (L[0] !== "# Backlog") gaps.push("starts with # Backlog");
  const sections: string[] = [];
  let item: { id: string; done: number; plain: number; q: number; a: number } | null = null;
  let needGoal = false;
  let section = "";
  const close = () => {
    if (item && (item.done !== 1 || item.plain < 1)) gaps.push(`${item.id}: body and one Done when`);
    if (item && item.a > item.q) gaps.push(`${item.id}: Answer without Question`);
    item = null;
  };
  L.forEach((l, i) => {
    if (i === 0 || !l.trim()) return;
    if (needGoal) {
      needGoal = false;
      if (/^Goal: \S/.test(l)) return;
      gaps.push(`line ${i + 1}: Goal expected`);
    }
    let m;
    if ((m = l.match(/^## (.+)$/))) {
      close();
      section = m[1];
      sections.push(section);
    } else if ((m = l.match(/^### (.+)$/))) {
      close();
      if (!/^M\d+ \S/.test(m[1]) || section !== "Open items") gaps.push(`line ${i + 1}: milestone heading`);
      needGoal = true;
    } else if (l.startsWith("- ")) {
      close();
      if (!ITEM_LINE.test(l)) gaps.push(`line ${i + 1}: item line`);
      item = { id: l.match(/\*\*(T\d+)\*\*/)?.[1] ?? "?", done: 0, plain: 0, q: 0, a: 0 };
    } else if (/^ {2}\S/.test(l) && item) {
      if (/^ {2}Done when: \S/.test(l)) item.done++;
      else if (/^ {2}Question: \S/.test(l)) item.q++;
      else if (/^ {2}Answer: \S/.test(l)) item.a++;
      else item.plain++;
    } else gaps.push(`line ${i + 1}: not part of the layout: ${l}`);
  });
  close();
  if (whole && sections.join("|") !== "Inbox|Open items|Parked") gaps.push(`sections: ${sections.join(", ")}`);
  return gaps;
}

const note: NewItem = { type: "bug", title: "Fix the dropped edge", body: "The edge drops. It should not.", doneWhen: "the edge holds" };

describe("every project's backlog shows without loss", () => {
  it("is in layout, so the checks below are about the parser", () => {
    for (const name of PROJECTS) expect(layoutGaps(backlogOf(name)), name).toEqual([]);
  });

  it.each(PROJECTS)("%s: every line is a heading, a goal, an item or part of an item", (name) => {
    const src = backlogOf(name);
    const b = parseBacklog(src);
    const covered = new Set<number>();
    // `# Backlog`.
    covered.add(0);
    for (const s of b.sections) {
      covered.add(s.start);
      for (const g of s.groups) {
        covered.add(g.start);
        expect(g.goal, `${g.title} has a goal`).not.toBeNull();
        covered.add(g.head);
      }
    }
    for (const c of b.cards) for (let i = c.line; i < c.line + c.span; i++) covered.add(i);
    const lost = b.lines.map((l, i) => ({ l, i })).filter((x) => x.l.trim() && !covered.has(x.i));
    expect(lost).toEqual([]);
    // The text comes back as it went in.
    expect(b.lines.join(b.eol)).toBe(src);
    // Every item line of the file is a card with its ID, type and title.
    const itemLines = src.split("\n").filter((l) => l.startsWith("- "));
    expect(b.cards.map((c) => c.raw)).toEqual(itemLines);
    for (const c of b.cards) {
      expect(c.id).toMatch(/^T\d+$/);
      expect(TYPES).toContain(c.type);
      expect(c.text.length).toBeGreaterThan(0);
      expect(c.body).toContain("Done when: ");
    }
    // Sections in the file's order, headings with the column they feed.
    expect(b.sections.map((s) => s.title)).toEqual(["Inbox", "Open items", "Parked"]);
    expect(b.sections.map((s) => s.column)).toEqual(["inbox", "open", "parked"]);
  });

  it.each(PROJECTS)("%s: every changelog line is a heading or an entry", (name) => {
    const src = logOf(name);
    const done = parseChangelog(src, Infinity);
    const bullets = src.split("\n").filter((l) => l.startsWith("- "));
    expect(done).toHaveLength(bullets.length);
    expect(new Set(done.map((d) => d.ratingKey)).size).toBe(done.length);
    expect(done.every((d) => d.id && d.heading)).toBe(true);
    expect(src.split("\n")[2]).toBe("## Unreleased");
    expect(doneStats(src).total).toBe(done.length);
    const headings = src.split("\n").filter((l) => l.startsWith("## ")).map((l) => l.slice(3));
    expect([...new Set(done.map((d) => d.heading))]).toEqual(headings.filter((h) => done.some((d) => d.heading === h)));
  });
});

describe("parse", () => {
  it("reads the sections, milestones and goals of a backlog with all three", () => {
    const b = parseBacklog(doctors);
    expect(ids(doctors, "open")).toEqual(["T22", "T23", "T25", "T32", "T33", "T8", "T5", "T6"]);
    expect(cards(doctors, "open").map((c) => c.group)).toEqual([
      null, null, null, "M2 Built on Glaze", "M2 Built on Glaze", "M3 Finished and customized", "M3 Finished and customized", "M4 Simple CMS",
    ]);
    const open = b.sections.find((s) => s.column === "open")!;
    expect(open.groups.map((g) => g.title)).toEqual(["M2 Built on Glaze", "M3 Finished and customized", "M4 Simple CMS"]);
    expect(open.groups[0].goal).toMatch(/^Every part of the site is built from Glaze components/);
    expect(open.groups[0].head).toBe(open.groups[0].start + 1);
    expect(byId(doctors, "T22")).toMatchObject({ type: "chore", text: "Clinic email and accessibility contact" });
    expect(byId(doctors, "T22").body).toMatch(/^`check:launch` still fails[^\n]*\nDone when: [^\n]*\nQuestion: Which email/);
    expect(byId(doctors, "T22").span).toBe(4);
  });

  it("reads Inbox, Open and Parked", () => {
    expect(ids(records, "inbox")).toEqual(["T18", "T19", "T20"]);
    expect(cards(records, "open")).toHaveLength(16);
    expect(ids(records, "parked")).toEqual(["T21", "T22", "T23", "T24"]);
    expect(ids(duet, "parked")).toEqual(["T2", "T3", "T4", "T5", "T6", "T7", "T8"]);
    expect(cards(duet, "open")).toHaveLength(0);
    expect(ids(glaze, "inbox")).toEqual(["T3", "T4", "T5", "T6"]);
    expect(ids(baton, "open")).toEqual(["T6", "T7", "T8", "T9", "T10"]);
    expect(byId(baton, "T6").group).toBe("M1 v1");
  });

  it("finds a question that has no answer", () => {
    expect(waiting(byId(records, "T2"))).toBe(true);
    expect(waiting(byId(records, "T3"))).toBe(false);
    const answered = "## Open items\n- **T1** `bug` Three word title\n  Why.\n  Done when: ok.\n  Question: a?\n  Answer: b.\n  Question: c?\n";
    expect(waiting(byId(answered, "T1"))).toBe(true);
    expect(waiting(byId(answered + "  Answer: d.\n", "T1"))).toBe(false);
  });

  it("reads Inbox and Parked as sections without milestones, and keeps prose out of items", () => {
    expect(cards(duet).some((c) => c.raw.includes("# Backlog"))).toBe(false);
    expect(parseBacklog(duet).sections.every((s) => s.groups.length === 0)).toBe(true);
  });

  it("does not read items inside a code fence", () => {
    const src = "# Backlog\n\n## Inbox\n```\n- **T9** `bug` fake\n```\n## Open items\n- **T1** `bug` real\n";
    expect(cards(src).map((c) => c.id)).toEqual(["T1"]);
  });

  it("reads the changelog: Unreleased, versions and dropped lines", () => {
    const done = parseChangelog(batonLog, Infinity);
    expect(done.map((d) => [d.id, d.heading, d.dropped])).toEqual([
      ["T5", "Unreleased", false],
      ["T4", "Unreleased", true],
      ["T3", "Unreleased", true],
      ["T2", "Unreleased", true],
      ["T1", "Unreleased", false],
    ]);
    expect(done[0]).toMatchObject({ type: "feat", title: "Find projects in Develop" });
    expect(done[0].text.startsWith("Baton lists every folder")).toBe(true);
    expect(done[1]).toMatchObject({ type: null, title: null, text: "split into T5 to T10 under M1 v1." });
    expect(parseChangelog(batonLog, 2).map((d) => d.id)).toEqual(["T5", "T4"]);
  });
});

describe("edits keep the format", () => {
  it("adds to an empty Inbox with the next ID and a Done when line", () => {
    const out = addToInbox(baton, batonLog, note);
    expect(out).toContain("## Inbox\n- **T11** `bug` Fix the dropped edge\n  The edge drops. It should not.\n  Done when: the edge holds\n\n## Open items");
    expect(layoutGaps(out)).toEqual([]);
    expect(ids(out, "inbox")).toEqual(["T11"]);
    expect(deleteCard(out, byId(out, "T11"))).toBe(baton);
  });

  it("adds after the last item of a full Inbox, taking an ID above both files", () => {
    const out = addToInbox(records, recordsLog, note);
    expect(ids(out, "inbox")).toEqual(["T18", "T19", "T20", "T25"]);
    expect(layoutGaps(out)).toEqual([]);
    expect(deleteCard(out, byId(out, "T25"))).toBe(records);
  });

  it("adds to an Inbox that sits after a blank line, like the file", () => {
    const out = addToInbox(duet, logOf("duet"), note);
    expect(out).toContain("## Inbox\n- **T9** `bug`");
    expect(layoutGaps(out)).toEqual([]);
  });

  it("writes an item as a title line and an indented body", () => {
    expect(itemLines("T3", { type: "ux", title: " A title\nhere ", body: "One.\n\nTwo.", doneWhen: "it works" })).toEqual([
      "- **T3** `ux` A title here",
      "  One.",
      "  Two.",
      "  Done when: it works",
    ]);
    expect(addToInbox(baton, null, { ...note, title: "  " })).toBe(baton);
  });

  it("escapes a body line that would open a code fence", () => {
    const out = addToInbox(baton, batonLog, { ...note, body: "see:\n```ts\ncode" });
    expect(cards(out).map((c) => c.id)).toEqual(["T11", "T6", "T7", "T8", "T9", "T10"]);
    expect(out).toContain("  \\```ts\n");
  });

  it("edits only the text, keeping bullet, ID and type", () => {
    const c = byId(records, "T3");
    const out = editCard(records, c, "Speed up\nfirst cover load", c.body);
    expect(byId(out, "T3").raw).toBe("- **T3** `ux` Speed up first cover load");
    keepsOrder(records, out, [c.raw, byId(out, "T3").raw]);
  });

  it("reads the title and body, and edits them separately", () => {
    const src = "# Backlog\n\n## Open items\n\n- **T1** `feat` Short title\n  First line.\n  Done when: ok.\n- **T2** `bug` two\n";
    const c = byId(src, "T1");
    expect(c.text).toBe("Short title");
    expect(c.body).toBe("First line.\nDone when: ok.");
    expect(editCard(src, c, "New title")).toBe(src.replace("Short title", "New title"));
    expect(editCard(src, c, "New title", c.body)).toBe(src.replace("Short title", "New title"));
    const out = editCard(src, c, "Short title", "One.\n\nDone when: two.");
    expect(out).toBe("# Backlog\n\n## Open items\n\n- **T1** `feat` Short title\n  One.\n  Done when: two.\n- **T2** `bug` two\n");
    expect(editCard(src, c, "Short title", "  ")).toBe("# Backlog\n\n## Open items\n\n- **T1** `feat` Short title\n- **T2** `bug` two\n");
    const two = byId(src, "T2");
    expect(editCard(src, two, "two", "why")).toBe(src.replace("`bug` two\n", "`bug` two\n  why\n"));
    expect(editCard(src, c, "Short title", c.body)).toBe(src);
  });

  it("moves an Inbox item to the end of the items with no milestone", () => {
    const out = moveCard(glaze, byId(glaze, "T3"), { column: "open" });
    expect(layoutGaps(out)).toEqual([]);
    // Glaze has only M1 v1 in Open, so the item lands above it, and below no one.
    expect(out).toContain("## Open items\n- **T3** `feat` Opaque hover for ListRow");
    expect(byId(out, "T3").group).toBeNull();
    expect(ids(out, "open")).toEqual(["T3", "T2"]);
    expect(ids(out, "inbox")).toEqual(["T4", "T5", "T6"]);
    expect(out.indexOf("- **T3**")).toBeLessThan(out.indexOf("### M1 v1"));
  });

  it("moves an item after the last item with no milestone, and into a milestone", () => {
    const out = moveCard(doctors, byId(doctors, "T22"), { column: "open", group: "M4 Simple CMS" });
    expect(byId(out, "T22").group).toBe("M4 Simple CMS");
    expect(ids(out, "open")).toEqual(["T23", "T25", "T32", "T33", "T8", "T5", "T6", "T22"]);
    const top = moveCard(out, byId(out, "T6"), { column: "open" });
    expect(ids(top, "open").slice(0, 3)).toEqual(["T23", "T25", "T6"]);
    expect(byId(top, "T6").group).toBeNull();
    expect(layoutGaps(out)).toEqual([]);
    expect(layoutGaps(top)).toEqual([]);
  });

  it("moves an item into a milestone that has none yet, below its Goal line", () => {
    const src = "# Backlog\n\n## Inbox\n- **T9** `bug` Nine\n  Why.\n  Done when: ok.\n\n## Open items\n\n### M1 v1\nGoal: one.\n\n## Parked\n";
    const out = moveCard(src, byId(src, "T9"), { column: "open", group: "M1 v1" });
    expect(out).toBe("# Backlog\n\n## Inbox\n\n## Open items\n\n### M1 v1\nGoal: one.\n- **T9** `bug` Nine\n  Why.\n  Done when: ok.\n\n## Parked\n");
    expect(byId(out, "T9").group).toBe("M1 v1");
  });

  it("moves Open to Parked and back, and the file comes back", () => {
    const c = byId(records, "T17");
    const parked = moveCard(records, c, { column: "parked" });
    expect(ids(parked, "parked")).toEqual(["T21", "T22", "T23", "T24", "T17"]);
    expect(ids(parked, "open")).not.toContain("T17");
    expect(layoutGaps(parked)).toEqual([]);
    const back = moveCard(parked, byId(parked, "T17"), { column: "open", group: "M1 v1" });
    expect(back).toBe(records);
  });

  it("moves into an empty Parked section", () => {
    const out = moveCard(baton, byId(baton, "T10"), { column: "parked" });
    expect(out.endsWith("## Parked\n- **T10** `feat` Close a finished milestone\n  When no item is left under a milestone, the same commit removes its heading and goal line, raises the version in `concept.md` (1.0 after M1, then 0.1 more) and turns `## Unreleased` into `## <version> (<date>)`.\n  Done when: landing the last item of a fixture milestone makes that one commit, and the check passes.\n")).toBe(true);
    expect(layoutGaps(out)).toEqual([]);
  });

  it("moves within a column before another card", () => {
    const out = moveCard(records, byId(records, "T9"), { column: "open", group: "M1 v1", before: byId(records, "T3") });
    expect(ids(out, "open").slice(0, 3)).toEqual(["T2", "T9", "T3"]);
    keepsOrder(records, out, byId(records, "T9").extra.concat(byId(records, "T9").raw));
    expect(layoutGaps(out)).toEqual([]);
  });

  it("dropping a card where it already is changes nothing", () => {
    const c = byId(records, "T17");
    expect(moveCard(records, c, { column: "open", group: "M1 v1" })).toBe(records);
    expect(moveCard(records, c, { column: "open", group: "M1 v1", before: c })).toBe(records);
  });

  it("keeps CRLF line endings", () => {
    const crlf = baton.replace(/\n/g, "\r\n");
    const out = addToInbox(crlf, batonLog, note);
    expect(out).toContain("## Inbox\r\n- **T11**");
    expect(out.replace(/\r\n/g, "\n")).toBe(addToInbox(baton, batonLog, note));
  });

  it("refuses a stale card", () => {
    const c = byId(records, "T3");
    const changed = records.replace("Speed up first cover", "Make first cover");
    expect(() => editCard(changed, c, "y")).toThrow();
    expect(() => moveCard(changed, c, { column: "parked" })).toThrow();
    expect(() => deleteCard(changed, c)).toThrow();
  });

  it("places a section that is missing before the next one", () => {
    const src = "# Backlog\n\n## Inbox\n- **T1** `bug` One two three\n  x\n  Done when: y.\n\n## Parked\n";
    const out = moveCard(src, byId(src, "T1"), { column: "open" });
    expect(out).toBe("# Backlog\n\n## Inbox\n\n## Open items\n- **T1** `bug` One two three\n  x\n  Done when: y.\n\n## Parked\n");
  });

  it("carries indented continuation lines with the card", () => {
    const src = "## Open items\n\n- **T1** `feat` one\n  step a\n  step b\n- **T2** `bug` two\n";
    const a = byId(src, "T1");
    expect(a.span).toBe(3);
    expect(moveCard(src, a, { column: "open" })).toBe("## Open items\n\n- **T2** `bug` two\n- **T1** `feat` one\n  step a\n  step b\n");
  });
});

describe("IDs", () => {
  it("accepts only T and a number", () => {
    for (const ok of ["T1", "T12", "T100"]) expect(isId(ok)).toBe(true);
    for (const bad of ["U22", "C24b", "t1", "T", "22", "T1a", "TT1", "Clinic merged into Landing"]) expect(isId(bad)).toBe(false);
  });

  it("keeps other bold text in the text", () => {
    const b = parseBacklog("## Inbox\n- **Clinic merged into Landing** `ux` text here\n");
    expect(b.cards[0]).toMatchObject({ id: null, type: null, text: "**Clinic merged into Landing** `ux` text here" });
  });

  it("is one more than the highest T in both files, and never reuses one", () => {
    expect(nextId(baton, batonLog)).toBe("T11");
    // The highest is in the changelog.
    expect(nextId(glaze, glazeLog)).toBe("T14");
    expect(nextId(doctors, doctorsLog)).toBe("T34");
    expect(nextId(records, recordsLog)).toBe("T25");
    expect(nextId("# Backlog\n", null)).toBe("T1");
    expect(nextId(baton, null)).toBe("T11");
    expect(idInUse(glaze, glazeLog, "T13")).toBe(true);
    expect(idInUse(glaze, glazeLog, "t7")).toBe(true);
    expect(idInUse(glaze, glazeLog, "T99")).toBe(false);
    // An ID that was dropped stays used.
    expect(idInUse(baton, batonLog, "T4")).toBe(true);
    // IDs in a code fence are not used.
    expect(nextId("# Backlog\n```\n- **T40** `bug` x\n```\n", null)).toBe("T1");
  });
});

describe("delete, type and triage", () => {
  it("deletes a card with its body and nothing else", () => {
    const src = "## Open items\n\n- **T1** `feat` one\n  step a\n- **T2** `bug` two\n\n## Parked\n";
    expect(deleteCard(src, byId(src, "T1"))).toBe("## Open items\n\n- **T2** `bug` two\n\n## Parked\n");
    const one = deleteCard(src, byId(src, "T1"));
    expect(deleteCard(one, byId(one, "T2"))).toBe("## Open items\n\n## Parked\n");
  });

  it("deletes a milestone's item and leaves its heading and goal", () => {
    const out = deleteCard(records, byId(records, "T17"));
    expect(out).toContain("### M1 v1\nGoal: A user can pick");
    expect(ids(out, "open")).not.toContain("T17");
    expect(layoutGaps(out)).toEqual([]);
  });

  it("sets the type, keeping everything else", () => {
    const c = byId(records, "T3");
    const out = setType(records, c, "bug");
    expect(byId(out, "T3").raw).toBe(c.raw.replace("`ux`", "`bug`"));
    keepsOrder(records, out, [c.raw, byId(out, "T3").raw]);
    expect(setType(records, c, "ux")).toBe(records);
  });

  it("offers bug, feat, ux and chore only", () => {
    expect([...TYPES]).toEqual(["bug", "feat", "ux", "chore"]);
  });

  it("triages an Inbox item to the end of a milestone, as an item of the new shape", () => {
    const note = byId(records, "T19");
    const out = triageCard(records, note, { id: "T25", type: "bug", group: "M1 v1", text: "Fix tonearm edge drop" });
    expect(ids(out, "inbox")).toEqual(["T18", "T20"]);
    expect(ids(out, "open").at(-1)).toBe("T25");
    expect(byId(out, "T25")).toMatchObject({ group: "M1 v1", column: "open", raw: "- **T25** `bug` Fix tonearm edge drop" });
    expect(byId(out, "T25").body).toContain("Done when: ");
    expect(layoutGaps(out)).toEqual([]);
  });

  it("triages before a card in the same milestone, and ignores one from another", () => {
    const note = byId(doctors, "T22");
    // T22 is not in the Inbox: refused.
    expect(() => triageCard(doctors, note, { id: "T40", type: "ux", group: null, text: "x" })).toThrow();
    const rec = byId(records, "T18");
    const out = triageCard(records, rec, { id: "T25", type: "ux", group: "M1 v1", text: "x y z" }, byId(records, "T4"));
    expect(ids(out, "open").slice(0, 3)).toEqual(["T2", "T3", "T25"]);
  });

  it("writes the triaged body as indented lines in place of the note's own", () => {
    const src = "# Backlog\n\n## Inbox\n- **T1** `feat` rough idea\n  detail\n\n## Open items\n- **T2** `bug` a b c\n  x\n  Done when: y.\n";
    const out = triageCard(src, byId(src, "T1"), { id: "T3", type: "feat", group: null, text: "Rough idea", body: "Do it.\n\nWhy: detail.\nDone when: done." });
    expect(out).toBe("# Backlog\n\n## Inbox\n\n## Open items\n- **T2** `bug` a b c\n  x\n  Done when: y.\n- **T3** `feat` Rough idea\n  Do it.\n  Why: detail.\n  Done when: done.\n");
  });
});

describe("triage prompt", () => {
  it("lists the milestones, items and recent work", () => {
    const p = triagePrompt(parseBacklog(records), recordsLog, "make it faster");
    expect(p).toContain("Inbox note: make it faster");
    expect(p).toContain("3 to 8 words");
    expect(p).toContain("- M1 v1\n  - T2:");
    expect(p).toContain("Recently done:\n  - T1:");
    expect(p).not.toContain("**T2**");
    for (const l of p.split("\n").filter((l) => l.startsWith("  - T2"))) expect(l.length).toBeLessThan(100);
  });

  it("says so when Open has no milestones", () => {
    const p = triagePrompt(parseBacklog(duet), null, "x");
    expect(p).toContain("no groups, so group is null");
    expect(p).not.toContain("Recently done");
  });

  it("reads and repairs the answer", () => {
    const ok = parseTriage('{"type":"ux","group":"M1 v1","text":" a\\nb ","duplicateOf":"T2"}', ["M1 v1", "M2 x"]);
    expect(ok).toEqual({ type: "ux", group: "M1 v1", model: "sonnet", effort: "medium", text: "a b", body: "", duplicateOf: "T2" });
    const bad = parseTriage('{"type":"ax","group":"Elsewhere","text":"t","duplicateOf":"hello"}', ["M1 v1"]);
    expect(bad).toEqual({ type: "feat", group: "M1 v1", model: "sonnet", effort: "medium", text: "t", body: "", duplicateOf: null });
    const titled = parseTriage('{"type":"ux","group":null,"title":" Short\\ntitle ","body":"  one\\n\\n two ","duplicateOf":null}', []);
    expect(titled).toMatchObject({ text: "Short title", body: "one\ntwo" });
    expect(parseTriage('{"type":"bug","group":"M1 v1","text":"t","duplicateOf":null}', []).group).toBeNull();
  });

  it("escapes a body line that would open a code fence", () => {
    const src = "## Open items\n\n- **T1** `feat` One\n- **T2** `feat` Two\n";
    const b = parseBacklog(src);
    const out = editCard(src, b.cards[0], "One", "see:\n```ts\ncode\n~~~");
    expect(parseBacklog(out).cards.map((c) => c.id)).toEqual(["T1", "T2"]);
    expect(out).toContain("  \\```ts\n");
    expect(out).toContain("  \\~~~\n");
  });
});

describe("model and effort", () => {
  it("reads the model and effort from triage and repairs them", () => {
    const ok = parseTriage('{"type":"bug","group":null,"title":"t","duplicateOf":null,"model":"opus","effort":"high"}', []);
    expect(ok).toMatchObject({ model: "opus", effort: "high" });
    expect(parseTriage('{"type":"bug","title":"t","model":"gpt","effort":"max"}', [])).toMatchObject({ model: "sonnet", effort: "medium" });
    expect(repairSetting("haiku", undefined)).toEqual({ model: "haiku", effort: "medium" });
    expect(triagePrompt(parseBacklog(records), recordsLog, "x")).toContain("haiku with low effort");
  });

  it("finds a stored setting without regard to case and labels it", () => {
    expect(settingFor({ T22: { model: "opus", effort: "high" } }, "t22")).toEqual({ model: "opus", effort: "high", explicit: true });
    expect(settingFor({ T22: { model: "haiku" } }, "T22")).toEqual({ model: "haiku", effort: "medium", explicit: true });
    expect(settingFor({}, "T22")).toEqual({ model: "sonnet", effort: "medium", explicit: false });
    const withDefault = { "*": { model: "haiku", effort: "low" }, T22: { model: "opus" } } as const;
    expect(settingFor(withDefault, "T23")).toEqual({ model: "haiku", effort: "low", explicit: false });
    expect(settingFor(withDefault, "T22")).toEqual({ model: "opus", effort: "low", explicit: true });
    expect(projectSetting(withDefault)).toEqual({ model: "haiku", effort: "low" });
    expect(projectSetting({})).toEqual({ model: "sonnet", effort: "medium" });
    expect(settingLabel("sonnet", "medium")).toBe("Sonnet \u00b7 medium");
  });

  it("asks only about Open cards that have an ID and no setting", () => {
    const b = parseBacklog(records);
    const all = unsetCards(b, {});
    expect(all.map((c) => c.id)).toEqual(cards(records, "open").map((c) => c.id));
    expect(unsetCards(b, { T2: { model: "opus" } }).map((c) => c.id)).not.toContain("T2");
    expect(unsetCards(b, {}, (c) => c.id === "T3").map((c) => c.id)).not.toContain("T3");
    const p = suggestPrompt(all.slice(0, 2));
    expect(p).toContain("- T2:");
    expect(p).toContain("opus with high effort");
  });

  it("tells the model never to suggest fable", () => {
    expect(MODEL_RULE).toContain("Never suggest fable: it is chosen by hand only.");
    expect(suggestPrompt([])).toContain("Never suggest fable");
    expect(triagePrompt(parseBacklog(records), recordsLog, "x")).toContain("Never suggest fable");
  });

  it("adds the project's accepted rules to the Suggest prompt, naming the card's type", () => {
    const rule: AcceptedRule = { itemType: "bug", from: "haiku", to: "sonnet", runs: 9, failed: 4, at: 1 };
    const board = parseBacklog("## Open items\n- **T1** `bug` Crash on save\n- **T2** `feat` New thing\n");
    const open = board.cards.filter((c) => c.column === "open");
    const line = "This project's results: for `bug` items use sonnet, not haiku (4 of 9 runs on haiku failed).";
    const p = suggestPrompt(open, [rule]);
    expect(p).toContain(line);
    expect(p).toContain("- T1: (bug) Crash on save");
    expect(p.indexOf(MODEL_RULE)).toBeLessThan(p.indexOf(line));
    expect(suggestPrompt(open)).not.toContain("This project's results");
    const t = triagePrompt(parseBacklog(records), recordsLog, "x", [rule, { ...rule, itemType: "feat", from: "opus", to: "sonnet", runs: 6, failed: 0 }]);
    expect(t).toContain(line);
    expect(t).toContain("for `feat` items use sonnet, not opus (all 6 runs on opus passed).");
  });

  it("keeps only the IDs asked about and repairs each answer", () => {
    const json = '{"items":[{"id":"t2","model":"haiku","effort":"low"},{"id":"ZZ9","model":"opus","effort":"high"},{"id":"T3","model":"x","effort":"high"}]}';
    expect(parseSuggestions(json, ["T2", "T3"])).toEqual({
      T2: { model: "haiku", effort: "low" },
      T3: { model: "sonnet", effort: "high" },
    });
    expect(parseSuggestions("{}", ["T2"])).toEqual({});
  });
});

describe("saveCard", () => {
  const src =
    "# Backlog\n\n## Open items\n\n### M1 v1\nGoal: one.\n- **T1** `feat` One\n  body one\n  Done when: a.\n- **T2** `bug` Two\n  body\n  Done when: b.\n\n### M2 Next\nGoal: two.\n- **T3** `ux` Three\n  body\n  Done when: c.\n";

  it("applies title, body, type and milestone in one pass", () => {
    const c = byId(src, "T1");
    const out = saveCard(src, c, { title: "Uno", body: "line a\nline b\nDone when: z.", type: "ux", group: "M2 Next" });
    expect(cards(out).map((x) => x.id)).toEqual(["T2", "T3", "T1"]);
    expect(byId(out, "T1")).toMatchObject({ text: "Uno", type: "ux", group: "M2 Next", body: "line a\nline b\nDone when: z." });
    expect(layoutGaps(out, false)).toEqual([]);
  });

  it("moves to the items with no milestone with a null group", () => {
    const out = saveCard(src, byId(src, "T3"), { title: "Three", body: byId(src, "T3").body, group: null });
    expect(byId(out, "T3").group).toBeNull();
    expect(out.indexOf("- **T3**")).toBeLessThan(out.indexOf("### M1 v1"));
    expect(layoutGaps(out, false)).toEqual([]);
  });

  it("changes nothing when nothing changed", () => {
    const c = byId(src, "T2");
    expect(saveCard(src, c, { title: c.text, body: c.body, type: c.type!, group: c.group })).toBe(src);
  });

  it("leaves the body alone when asked and refuses a stale card", () => {
    const c = byId(src, "T1");
    expect(byId(saveCard(src, c, { title: "Uno", body: "ignored" }, false), "T1").body).toBe("body one\nDone when: a.");
    expect(() => saveCard(src.replace("One", "Won"), c, { title: "x", body: "" })).toThrow("stale card");
  });
});

describe("every Done line", () => {
  it("keeps every line of Doctors' changelog, each with its own stable key", () => {
    const done = parseChangelog(doctorsLog, Infinity);
    const bullets = doctorsLog.split("\n").filter((l) => l.startsWith("- ")).length;
    expect(done.length).toBe(bullets);
    expect(done.length).toBeGreaterThanOrEqual(25);
    expect(new Set(done.map((d) => d.ratingKey)).size).toBe(done.length);
  });

  it("reads a landed line as ID, type, title and sentence, and a dropped line as why", () => {
    const log = "# Changelog\n\n## Unreleased\n- **T9** `bug` Fix: the thing: it works.\n- **T5** dropped: not needed.\n\n## 1.0 (2026-12-20)\n- **T2** `feat` Short title: one sentence.\n  - a note under it\n- not an entry\n";
    const out = parseChangelog(log, Infinity);
    expect(out).toHaveLength(3);
    expect(out[0]).toMatchObject({ id: "T9", type: "bug", title: "Fix", text: "the thing: it works.", heading: "Unreleased", dropped: false });
    expect(out[1]).toMatchObject({ id: "T5", type: null, title: null, text: "not needed.", dropped: true });
    expect(out[2]).toMatchObject({ id: "T2", heading: "1.0 (2026-12-20)", ratingKey: "T2" });
  });

  it("an ID that appears twice falls back to the text for the older line", () => {
    const keys = parseChangelog("## Unreleased\n- **T1** `bug` One: a.\n- **T1** `bug` One: b.\n", Infinity).map((d) => d.ratingKey);
    expect(keys[0]).toBe("T1");
    expect(keys[1]).toMatch(/^line:[0-9a-f]{8}$/);
  });

  it("keys stay the same when lines are added above", () => {
    const log = "## Unreleased\n- **T1** `bug` One: a.\n";
    const before = parseChangelog(log, Infinity).map((d) => d.ratingKey);
    const after = parseChangelog("## Unreleased\n- **T2** `bug` Two: b.\n- **T1** `bug` One: a.\n", Infinity).map((d) => d.ratingKey);
    expect(after.slice(1)).toEqual(before);
  });
});

describe("doneStats", () => {
  const log = [
    "# Changelog",
    "",
    "## Unreleased",
    "- **T9** `bug` Nine: n.",
    "- **T8** dropped: no.",
    "",
    "## 1.1 (2026-12-05)",
    "- **T3** `bug` Three: a.",
    "- **T2** `feat` Two: b.",
    "",
    "## 1.0 (2026-12-01)",
    "- **T1** `bug` One: c.",
    "  - not an entry",
    "",
    "## 0.9 (2026-11-20)",
    "- **T0** `chore` Old: d.",
  ].join("\n");

  it("counts every entry, today's, and the last seven days' by the dates of the version headings", () => {
    expect(doneStats(log, new Date(2026, 11, 5, 12))).toEqual({ total: 6, today: 2, week: 3 });
  });

  it("counts nothing as today on a day without a version, and drops versions older than a week", () => {
    expect(doneStats(log, new Date(2026, 11, 9, 12))).toEqual({ total: 6, today: 0, week: 2 });
    expect(doneStats(log, new Date(2026, 11, 20, 12))).toEqual({ total: 6, today: 0, week: 0 });
  });

  it("is zero for an empty file", () => {
    expect(doneStats("")).toEqual({ total: 0, today: 0, week: 0 });
  });
});
