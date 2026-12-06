import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  addToInbox,
  deleteCard,
  doneStats,
  editCard,
  groupLetter,
  idInUse,
  isId,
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
  unsetCards,
  triageCard,
  triagePrompt,
  type ColumnId,
} from "./backlog";
import type { AcceptedRule } from "./proposals";

// Copies of real files, read only. Tests never write to disk.
const duet = readFileSync(new URL("../../fixtures/projects/duet/backlog.md", import.meta.url), "utf8");
const duetLog = readFileSync(new URL("../../fixtures/projects/duet/changelog.md", import.meta.url), "utf8");
const baton = readFileSync(new URL("../../fixtures/projects/baton/backlog.md", import.meta.url), "utf8");
const batonLog = readFileSync(new URL("../../fixtures/projects/baton/changelog.md", import.meta.url), "utf8");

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
    const out = editCard(duet, c, "Home: sort files three ways.\n(Amit)", c.body);
    expect(byId(out, "S15").raw).toBe("- [ ] **S15** `feat` Home: sort files three ways. (Amit)");
    keepsOrder(duet, out, [c.raw, byId(out, "S15").raw]);
  });

  it("reads the title and body, and edits them separately", () => {
    const src = "## Open items\n\n- [ ] **A1** `feat` Short title\n  First line.\n    - sub\n- [ ] **A2** `bug` two\n";
    const c = byId(src, "A1");
    expect(c.text).toBe("Short title");
    expect(c.body).toBe("First line.\n  - sub");
    // Title only: the body lines stay byte for byte.
    expect(editCard(src, c, "New title")).toBe(src.replace("Short title", "New title"));
    expect(editCard(src, c, "New title", c.body)).toBe(src.replace("Short title", "New title"));
    // Body: rewritten with the card's indent; blank lines dropped.
    const out = editCard(src, c, "Short title", "One.\n\n- two");
    expect(out).toBe("## Open items\n\n- [ ] **A1** `feat` Short title\n  One.\n  - two\n- [ ] **A2** `bug` two\n");
    // Clearing the body removes its lines.
    expect(editCard(src, c, "Short title", "  ")).toBe("## Open items\n\n- [ ] **A1** `feat` Short title\n- [ ] **A2** `bug` two\n");
    // A card without a body gets one.
    const two = byId(src, "A2");
    expect(editCard(src, two, "two", "why")).toBe(src.replace("`bug` two\n", "`bug` two\n  why\n"));
    expect(editCard(src, c, "Short title", c.body)).toBe(src);
  });

  it("adds a multi-line Inbox note as a title and a body", () => {
    const out = addToInbox(baton, "first idea\nmore about it\n\nand this");
    expect(out).toContain("## Inbox\n- first idea\n  more about it\n  and this\n\n## Open items");
    const c = byText(out, "first idea");
    expect(c).toMatchObject({ text: "first idea", body: "more about it\nand this" });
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

describe("IDs", () => {
  it("accepts only real IDs", () => {
    for (const ok of ["U22", "C24b", "AX1", "ABC10"]) expect(isId(ok)).toBe(true);
    for (const bad of ["ABCD1", "u1", "U", "22", "U1ab", "Clinic merged into Landing"]) expect(isId(bad)).toBe(false);
  });

  it("keeps other bold text in the text", () => {
    const log = "# Log\n\n- **Clinic merged into Landing** `ux` text here\n- **C24** `ux` real\n";
    const out = parseChangelog(log, 5);
    expect(out.map((d) => d.id)).toEqual([null, "C24"]);
    expect(out[0]).toMatchObject({ title: "Clinic merged into Landing", type: "ux", text: "text here" });
    const b = parseBacklog("## Inbox\n- **Clinic merged into Landing** `ux` text here\n");
    expect(b.cards[0]).toMatchObject({ id: null, type: null, text: "**Clinic merged into Landing** `ux` text here" });
  });

  it("finds the next free number across both files", () => {
    expect(nextId(duet, duetLog, "C")).toBe("C31");
    expect(nextId(duet, duetLog, "Q")).toBe("Q15");
    expect(nextId(duet, duetLog, "Z")).toBe("Z1");
    expect(idInUse(duet, duetLog, "C30")).toBe(true);
    expect(idInUse(duet, duetLog, "c28")).toBe(true);
    expect(idInUse(duet, duetLog, "C99")).toBe(false);
  });

  it("finds a group's letter", () => {
    const b = parseBacklog(duet);
    expect(groupLetter(b, "Look and spacing")).toBe("U");
    expect(groupLetter(b, "Canvas")).toBe("C");
    expect(groupLetter(b, "Test reliability")).toBe("Q");
    expect(groupLetter(b, "Text")).toBeNull();
    expect(groupLetter(parseBacklog("## Open items\n- [ ] **B1** `bug` a\n- [ ] **B2** `bug` b\n- [ ] **R1** `bug` c\n"), null)).toBe("B");
    expect(groupLetter(parseBacklog("## Open items\n- loose\n"), null)).toBeNull();
  });
});

describe("delete, type and triage", () => {
  it("deletes a card with its notes and nothing else", () => {
    const src = "## Open items\n\n- [ ] **A1** `feat` one\n  - step a\n- [ ] **A2** `bug` two\n\n## Parked\n";
    expect(deleteCard(src, byId(src, "A1"))).toBe("## Open items\n\n- [ ] **A2** `bug` two\n\n## Parked\n");
    expect(deleteCard(deleteCard(src, byId(src, "A1")), byId(deleteCard(src, byId(src, "A1")), "A2"))).toBe("## Open items\n\n## Parked\n");
  });

  it("deletes an Inbox note and the file comes back with addToInbox", () => {
    const out = deleteCard(duet, byText(duet, "ungroup a frame"));
    expect(cards(out, "inbox")).toHaveLength(4);
    keepsOrder(duet, out, [byText(duet, "ungroup a frame").raw]);
  });

  it("sets the type, keeping everything else", () => {
    const c = byId(duet, "S15");
    const out = setType(duet, c, "bug");
    expect(byId(out, "S15").raw).toBe(c.raw.replace("`feat`", "`bug`"));
    keepsOrder(duet, out, [c.raw, byId(out, "S15").raw]);
    expect(setType(duet, c, "feat")).toBe(duet);
    const bare = "## Open items\n- [ ] **A1** text\n";
    expect(setType(bare, byId(bare, "A1"), "ux")).toBe("## Open items\n- [ ] **A1** `ux` text\n");
  });

  it("triages an Inbox note to the end of a group", () => {
    const note = byText(duet, "ungroup a frame");
    const out = triageCard(duet, note, { id: "C31", type: "feat", group: "Canvas", text: "Ungroup a frame.\nOne step." });
    expect(cards(out, "inbox")).toHaveLength(4);
    const c = byId(out, "C31");
    expect(c).toMatchObject({ group: "Canvas", type: "feat", column: "open", raw: "- [ ] **C31** `feat` Ungroup a frame. One step." });
    expect(cards(out, "open").map((x) => x.id).slice(4, 10)).toEqual(["C25", "C27", "C28", "C29", "C31", "S15"]);
    keepsOrder(duet, out, [note.raw, c.raw]);
  });

  it("triages before a card in the same group, and ignores a card from another group", () => {
    const note = byText(duet, "ungroup a frame");
    const out = triageCard(duet, note, { id: "C31", type: "ux", group: "Canvas", text: "x" }, byId(duet, "C27"));
    expect(cards(out, "open").map((x) => x.id).slice(4, 8)).toEqual(["C25", "C31", "C27", "C28"]);
    const other = triageCard(duet, note, { id: "C31", type: "ux", group: "Canvas", text: "x" }, byId(duet, "U22"));
    expect(cards(other, "open").map((x) => x.id).slice(4, 10)).toEqual(["C25", "C27", "C28", "C29", "C31", "S15"]);
  });

  it("keeps notes under the new item", () => {
    const src = "## Inbox\n- rough idea\n  - detail\n\n## Open items\n- [ ] **B1** `bug` a\n";
    const out = triageCard(src, byText(src, "rough idea"), { id: "B2", type: "feat", group: null, text: "Rough idea" });
    expect(out).toBe("## Inbox\n\n## Open items\n- [ ] **B1** `bug` a\n- [ ] **B2** `feat` Rough idea\n  - detail\n");
  });

  it("writes the triaged body as indented lines in place of the note's own", () => {
    const src = "## Inbox\n- rough idea\n  - detail\n\n## Open items\n- [ ] **B1** `bug` a\n";
    const out = triageCard(src, byText(src, "rough idea"), { id: "B2", type: "feat", group: null, text: "Rough idea", body: "Do it.\n\nWhy: detail." });
    expect(out).toBe("## Inbox\n\n## Open items\n- [ ] **B1** `bug` a\n- [ ] **B2** `feat` Rough idea\n  Do it.\n  Why: detail.\n");
    expect(byId(out, "B2")).toMatchObject({ text: "Rough idea", body: "Do it.\nWhy: detail." });
  });

  it("refuses a stale or non-Inbox card", () => {
    const note = byText(duet, "ungroup a frame");
    expect(() => triageCard(duet.replace("ungroup", "regroup"), note, { id: "C31", type: "ux", group: "Canvas", text: "x" })).toThrow();
    expect(() => triageCard(duet, byId(duet, "S15"), { id: "C31", type: "ux", group: "Canvas", text: "x" })).toThrow();
  });
});

describe("triage prompt", () => {
  it("lists the types, groups, items and recent work", () => {
    const p = triagePrompt(parseBacklog(duet), duetLog, "make it faster");
    expect(p).toContain("Inbox note: make it faster");
    expect(p).toContain("3 to 8 words");
    expect(p).toContain("**Types:**");
    expect(p).toContain("- Canvas\n  - C25:");
    expect(p).toContain("Recently done:\n  - Q9:");
    expect(p).not.toContain("**C25**");
    for (const l of p.split("\n").filter((l) => l.startsWith("  - C25"))) expect(l.length).toBeLessThan(100);
  });

  it("says so when Open has no groups", () => {
    const p = triagePrompt(parseBacklog("## Open items\n- [ ] **B1** `bug` a\n"), null, "x");
    expect(p).toContain("no groups, so group is null");
    expect(p).not.toContain("Recently done");
  });

  it("reads and repairs the answer", () => {
    const ok = parseTriage('{"type":"ux","group":"Canvas","text":" a\\nb ","letter":"C","duplicateOf":"C25"}', ["Canvas", "Text"]);
    expect(ok).toEqual({ type: "ux", group: "Canvas", model: "sonnet", effort: "medium", text: "a b", body: "", letter: "C", duplicateOf: "C25" });
    const bad = parseTriage('{"type":"nope","group":"Elsewhere","text":"t","letter":"cc","duplicateOf":"hello"}', ["Canvas"]);
    expect(bad).toEqual({ type: "feat", group: "Canvas", model: "sonnet", effort: "medium", text: "t", body: "", letter: "X", duplicateOf: null });
    const titled = parseTriage('{"type":"ux","group":null,"title":" Short\\ntitle ","body":"  one\\n\\n two ","letter":"C","duplicateOf":null}', []);
    expect(titled).toMatchObject({ text: "Short title", body: "one\ntwo" });
    expect(parseTriage('{"type":"bug","group":"Canvas","text":"t","letter":"B","duplicateOf":null}', []).group).toBeNull();
  });

  it("escapes a body line that would open a code fence", () => {
    const src = "## Open items\n\n- [ ] **A1** `feat` One\n- [ ] **A2** `feat` Two\n";
    const b = parseBacklog(src);
    const out = editCard(src, b.cards[0], "One", "see:\n```ts\ncode\n~~~");
    const after = parseBacklog(out);
    expect(after.cards.map((c) => c.id)).toEqual(["A1", "A2"]);
    expect(out).toContain("  \\```ts\n");
    expect(out).toContain("  \\~~~\n");
  });
});

describe("model and effort", () => {
  it("reads the model and effort from triage and repairs them", () => {
    const ok = parseTriage('{"type":"bug","group":null,"title":"t","letter":"B","duplicateOf":null,"model":"opus","effort":"high"}', []);
    expect(ok).toMatchObject({ model: "opus", effort: "high" });
    expect(parseTriage('{"type":"bug","title":"t","model":"gpt","effort":"max"}', [])).toMatchObject({ model: "sonnet", effort: "medium" });
    expect(repairSetting("haiku", undefined)).toEqual({ model: "haiku", effort: "medium" });
    expect(triagePrompt(parseBacklog(duet), duetLog, "x")).toContain("haiku with low effort");
  });

  it("finds a stored setting without regard to case and labels it", () => {
    expect(settingFor({ U22: { model: "opus", effort: "high" } }, "u22")).toEqual({ model: "opus", effort: "high", explicit: true });
    expect(settingFor({ U22: { model: "haiku" } }, "U22")).toEqual({ model: "haiku", effort: "medium", explicit: true });
    expect(settingFor({}, "U22")).toEqual({ model: "sonnet", effort: "medium", explicit: false });
    const withDefault = { "*": { model: "haiku", effort: "low" }, U22: { model: "opus" } } as const;
    expect(settingFor(withDefault, "U23")).toEqual({ model: "haiku", effort: "low", explicit: false });
    expect(settingFor(withDefault, "U22")).toEqual({ model: "opus", effort: "low", explicit: true });
    expect(projectSetting(withDefault)).toEqual({ model: "haiku", effort: "low" });
    expect(projectSetting({})).toEqual({ model: "sonnet", effort: "medium" });
    expect(settingLabel("sonnet", "medium")).toBe("Sonnet \u00b7 medium");
  });

  it("asks only about Open cards that have an ID and no setting", () => {
    const b = parseBacklog(duet);
    const all = unsetCards(b, {});
    expect(all.map((c) => c.id)).toEqual(cards(duet, "open").filter((c) => c.id).map((c) => c.id));
    expect(unsetCards(b, { U22: { model: "opus" } }).map((c) => c.id)).not.toContain("U22");
    expect(unsetCards(b, {}, (c) => c.id === "U23").map((c) => c.id)).not.toContain("U23");
    const p = suggestPrompt(all.slice(0, 2));
    expect(p).toContain("- U22:");
    expect(p).toContain("opus with high effort");
  });

  it("tells the model never to suggest fable", () => {
    expect(MODEL_RULE).toContain("Never suggest fable: it is chosen by hand only.");
    expect(suggestPrompt([])).toContain("Never suggest fable");
    expect(triagePrompt(parseBacklog(duet), duetLog, "x")).toContain("Never suggest fable");
  });

  it("adds the project's accepted rules to the Suggest prompt, naming the card's type", () => {
    const rule: AcceptedRule = { itemType: "bug", from: "haiku", to: "sonnet", runs: 9, failed: 4, at: 1 };
    const board = parseBacklog("## Open items\n- [ ] **B1** `bug` Crash on save\n- [ ] **F1** `feat` New thing\n");
    const open = board.cards.filter((c) => c.column === "open");
    const line = "This project's results: for `bug` items use sonnet, not haiku (4 of 9 runs on haiku failed).";
    const p = suggestPrompt(open, [rule]);
    expect(p).toContain(line);
    expect(p).toContain("- B1: (bug) Crash on save");
    expect(p.indexOf(MODEL_RULE)).toBeLessThan(p.indexOf(line));
    expect(suggestPrompt(open)).not.toContain("This project's results");
    expect(suggestPrompt(open, [])).not.toContain(line);
    const t = triagePrompt(parseBacklog(duet), duetLog, "x", [rule, { ...rule, itemType: "feat", from: "opus", to: "sonnet", runs: 6, failed: 0 }]);
    expect(t).toContain(line);
    expect(t).toContain("for `feat` items use sonnet, not opus (all 6 runs on opus passed).");
    expect(triagePrompt(parseBacklog(duet), duetLog, "x")).not.toContain("This project's results");
  });

  it("keeps only the IDs asked about and repairs each answer", () => {
    const json = '{"items":[{"id":"u22","model":"haiku","effort":"low"},{"id":"ZZ9","model":"opus","effort":"high"},{"id":"U23","model":"x","effort":"high"}]}';
    expect(parseSuggestions(json, ["U22", "U23"])).toEqual({
      U22: { model: "haiku", effort: "low" },
      U23: { model: "sonnet", effort: "high" },
    });
    expect(parseSuggestions("{}", ["U22"])).toEqual({});
  });
});

describe("saveCard", () => {
  const src = "## Open items\n\n### Canvas\n\n- [ ] **C1** `feat` One\n  body one\n- [ ] **C2** `bug` Two\n\n### Text\n\n- [ ] **T1** `ux` Three\n";

  it("applies title, body, type and group in one pass", () => {
    const c = byId(src, "C1");
    const out = saveCard(src, c, { title: "Uno", body: "line a\nline b", type: "ux", group: "Text" });
    const after = cards(out);
    expect(after.map((x) => x.id)).toEqual(["C2", "T1", "C1"]);
    const moved = byId(out, "C1");
    expect(moved).toMatchObject({ text: "Uno", type: "ux", group: "Text", body: "line a\nline b" });
    expect(parseBacklog(out).cards.length).toBe(3);
  });

  it("changes nothing when nothing changed", () => {
    const c = byId(src, "C2");
    expect(saveCard(src, c, { title: c.text, body: c.body, type: c.type!, group: c.group })).toBe(src);
  });

  it("leaves the body alone when asked and refuses a stale card", () => {
    const c = byId(src, "C1");
    expect(byId(saveCard(src, c, { title: "Uno", body: "ignored" }, false), "C1").body).toBe("body one");
    expect(() => saveCard(src.replace("One", "Won"), c, { title: "x", body: "" })).toThrow("stale card");
  });
});

describe("every Done line", () => {
  it("keeps every top-level line of Baton's changelog, each with its own stable key", () => {
    const done = parseChangelog(batonLog, Infinity);
    const bullets = batonLog.split("\n").filter((l) => /^[-*+] /.test(l)).length;
    expect(done.length).toBe(bullets);
    expect(done.length).toBeGreaterThanOrEqual(45);
    expect(new Set(done.map((d) => d.ratingKey)).size).toBe(done.length);
    expect(doneStats(batonLog).total).toBe(done.length);
  });

  it("reads the type, the commit and the key of a line with no ID", () => {
    const log = "## 2026-12-06\n- `bug` After a limit the retry knows. 412d69b\n- `feat` Fable is an option. 78d7bcd\n- Plain line with a PR #42\n- Plain line\n  - a note under it\n";
    const out = parseChangelog(log, Infinity);
    expect(out).toHaveLength(4);
    expect(out[0]).toMatchObject({ id: null, type: "bug", commit: "412d69b", ratingKey: "commit:412d69b" });
    expect(out[2]).toMatchObject({ type: null, commit: "#42", ratingKey: "commit:#42" });
    expect(out[3].commit).toBeNull();
    expect(out[3].ratingKey).toMatch(/^line:[0-9a-f]{8}$/);
  });

  it("an older line with a repeated ID falls back to its commit", () => {
    const keys = parseChangelog("- **B1** the board UI. cf3a0d1\n- **B1** Tauri scaffold. d45de06\n", Infinity).map((d) => d.ratingKey);
    expect(keys).toEqual(["B1", "commit:d45de06"]);
  });

  it("an ID wins, and a commit shared by two lines falls back to the text", () => {
    const log = "- **R4** `feat` Items at once. 2202928\n- `bug` Blocked item runs again. 2202928\n- `bug` Another on the same commit. 2202928\n";
    const keys = parseChangelog(log, Infinity).map((d) => d.ratingKey);
    expect(keys[0]).toBe("R4");
    expect(keys[1]).toBe("commit:2202928");
    expect(keys[2]).toMatch(/^line:/);
  });

  it("keys stay the same when lines are added above", () => {
    const log = "- `bug` One. abc1234\n- Two\n";
    const before = parseChangelog(log, Infinity).map((d) => d.ratingKey);
    const after = parseChangelog("- **Z1** new\n" + log, Infinity).map((d) => d.ratingKey);
    expect(after.slice(1)).toEqual(before);
  });
});

describe("doneStats", () => {
  const log = [
    "# Changelog",
    "",
    "## 2026-12-05",
    "- **A3** `bug` Three. abc1235",
    "- **Journey pages** `feat` Two. abc1234",
    "",
    "## 2026-12-01",
    "- **A1** `bug` One. abc1230",
    "  - not an entry",
    "- a line with no ID or title",
    "",
    "## 2026-11-20",
    "- **A0** `chore` Old. abc1200",
  ].join("\n");

  it("counts every entry, today's, and the last seven days'", () => {
    expect(doneStats(log, new Date(2026, 11, 5, 12))).toEqual({ total: 5, today: 2, week: 4 });
  });

  it("counts nothing as today on a day without a heading, and drops days older than a week", () => {
    expect(doneStats(log, new Date(2026, 11, 9, 12))).toEqual({ total: 5, today: 0, week: 2 });
  });

  it("is zero for an empty file", () => {
    expect(doneStats("")).toEqual({ total: 0, today: 0, week: 0 });
  });
});
