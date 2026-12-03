/**
 * backlog.md as a board, without losing anything.
 *
 * The file stays a list of lines. Parsing only points at the lines that are
 * cards; every edit splices those lines and leaves every other byte alone:
 * prose, rules, Parked, Milestones, code fences, blank lines, line endings.
 */

export type ColumnId = "inbox" | "open" | "wip" | "needs";

/** Board columns backed by backlog.md, in board order. Done comes from changelog.md. */
export const COLUMNS: { id: ColumnId; title: string; section: string }[] = [
  { id: "inbox", title: "Inbox", section: "Inbox" },
  { id: "open", title: "Open", section: "Open items" },
  { id: "wip", title: "WIP", section: "In progress" },
  { id: "needs", title: "Needs input", section: "Needs input" },
];

/** The canonical section order, used only to place a section that is missing. */
const SECTION_ORDER = ["inbox", "open items", "in progress", "needs input", "parked", "milestones"];

const ALIASES: Record<string, ColumnId> = {
  inbox: "inbox",
  "open items": "open",
  open: "open",
  "in progress": "wip",
  wip: "wip",
  "needs input": "needs",
};

export interface Card {
  /** Stable for one parse: line number plus text. */
  key: string;
  column: ColumnId;
  /** The `###` group inside the section, if any. */
  group: string | null;
  /** First line of the card. */
  line: number;
  /** Number of lines: the item and its indented continuation lines. */
  span: number;
  raw: string;
  checked: boolean | null;
  id: string | null;
  type: string | null;
  /** The editable text, after the bullet, checkbox, ID and type. */
  text: string;
  /** Where `text` starts in `raw`. */
  textStart: number;
  /** Continuation lines, as written. */
  extra: string[];
}

export interface Region {
  title: string;
  /** Heading line. */
  start: number;
  /** First line after the region. */
  end: number;
}

export interface Section extends Region {
  column: ColumnId | null;
  groups: Region[];
}

export interface Board {
  lines: string[];
  eol: string;
  sections: Section[];
  cards: Card[];
  /** Whether a heading is followed by a blank line before its first item. */
  blankAfterHeading: boolean;
}

export interface DoneEntry {
  key: string;
  id: string | null;
  /** A bold heading in place of an ID (`- **Journey pages** \`feat\` …`). */
  title: string | null;
  type: string | null;
  text: string;
}

const TITLE_TYPE = /^\*\*([^*]+)\*\*\s+(?:`([^`]+)`\s+)?/;

const ITEM = /^([-*+]) (?:\[([ xX])\] )?/;
const ID_TYPE = /^\*\*([^*]+)\*\*\s+(?:`([^`]+)`\s+)?/;
const ID_FORMAT = /^[A-Z]{1,3}[0-9]+[a-z]?$/;

/** An item ID: one to three capitals, digits, an optional lowercase letter (`U22`, `C24b`). */
export const isId = (s: string) => ID_FORMAT.test(s);

export const TYPES = ["bug", "ux", "feat", "ax", "chore"] as const;
const FENCE = /^\s*(```|~~~)/;

const isBlank = (s: string | undefined) => s === undefined || s.trim() === "";

function splitLines(src: string): { lines: string[]; eol: string } {
  const eol = src.includes("\r\n") ? "\r\n" : "\n";
  return { lines: src.split(eol), eol };
}

/** Which lines are inside a fenced code block (and so are never headings or items). */
function fencedLines(lines: string[]): boolean[] {
  const out = new Array<boolean>(lines.length).fill(false);
  let open: string | null = null;
  lines.forEach((l, i) => {
    const m = l.match(FENCE);
    if (open) {
      out[i] = true;
      if (m && m[1] === open) open = null;
    } else if (m) {
      out[i] = true;
      open = m[1];
    }
  });
  return out;
}

function parseItem(raw: string): Pick<Card, "checked" | "id" | "type" | "text" | "textStart"> | null {
  const m = raw.match(ITEM);
  if (!m) return null;
  let pos = m[0].length;
  const checked = m[2] === undefined ? null : m[2] !== " ";
  const rest = raw.slice(pos);
  const t = rest.match(ID_TYPE);
  let id: string | null = null;
  let type: string | null = null;
  // Other bold text (`**Clinic merged into Landing**`) is part of the text, not an ID.
  if (t && isId(t[1])) {
    id = t[1];
    type = t[2] ?? null;
    pos += t[0].length;
  }
  return { checked, id, type, text: raw.slice(pos), textStart: pos };
}

export function parseBacklog(src: string): Board {
  const { lines, eol } = splitLines(src);
  const fenced = fencedLines(lines);
  const sections: Section[] = [];
  let section: Section | null = null;
  let group: Region | null = null;

  const closeGroup = (i: number) => {
    if (group) group.end = i;
    group = null;
  };
  lines.forEach((l, i) => {
    if (fenced[i]) return;
    const h2 = l.match(/^## +(.+?)\s*$/);
    const h1 = /^# /.test(l);
    if (h2 || h1) {
      closeGroup(i);
      if (section) section.end = i;
      section = null;
      if (h2) {
        const title = h2[1];
        section = { title, start: i, end: lines.length, column: ALIASES[title.toLowerCase()] ?? null, groups: [] };
        sections.push(section);
      }
      return;
    }
    const h3 = l.match(/^###+ +(.+?)\s*$/);
    if (h3 && section) {
      closeGroup(i);
      group = { title: h3[1], start: i, end: section.end };
      section.groups.push(group);
    }
  });
  closeGroup(lines.length);

  const cards: Card[] = [];
  const seen = new Set<ColumnId>();
  for (const s of sections) {
    // The first section of a kind wins; a duplicate heading is left alone.
    if (!s.column || seen.has(s.column)) continue;
    seen.add(s.column);
    for (let i = s.start + 1; i < s.end; i++) {
      if (fenced[i]) continue;
      const parsed = parseItem(lines[i]);
      if (!parsed) continue;
      let span = 1;
      while (i + span < s.end && !fenced[i + span] && /^\s+\S/.test(lines[i + span])) span++;
      const g = s.groups.find((g) => i > g.start && i < g.end) ?? null;
      cards.push({
        key: `${i}:${lines[i]}`,
        column: s.column,
        group: g?.title ?? null,
        line: i,
        span,
        raw: lines[i],
        extra: lines.slice(i + 1, i + span),
        ...parsed,
      });
      i += span - 1;
    }
  }

  // Follow the file's habit for a blank line between a heading and its first item.
  let blankAfterHeading = true;
  for (const c of cards) {
    if (/^#/.test(lines[c.line - 1] ?? "")) {
      blankAfterHeading = false;
      break;
    }
    let j = c.line - 1;
    while (j >= 0 && isBlank(lines[j])) j--;
    if (j < c.line - 1 && /^#/.test(lines[j] ?? "")) break;
  }

  return { lines, eol, sections, cards, blankAfterHeading };
}

const join = (b: Board, lines: string[]) => lines.join(b.eol);

function sectionFor(b: Board, column: ColumnId): Section | undefined {
  return b.sections.find((s) => s.column === column);
}

/** Where a new card goes, and the lines to insert there. */
function placement(
  b: Board,
  column: ColumnId,
  item: string[],
  group: string | null,
  before: Card | null,
): { at: number; insert: string[] } {
  const { lines } = b;
  if (before) return { at: before.line, insert: item };

  const section = sectionFor(b, column);
  if (!section) {
    // Missing section: put it before the next section in canonical order.
    const want = COLUMNS.find((c) => c.id === column)!.section;
    const rank = SECTION_ORDER.indexOf(want.toLowerCase());
    const next = b.sections.find((s) => SECTION_ORDER.indexOf(s.title.toLowerCase()) > rank);
    if (next) {
      return { at: next.start, insert: ["## " + want, ...(b.blankAfterHeading ? [""] : []), ...item, ""] };
    }
    // At the end of the file, keeping a final newline if there is one.
    const at = lines[lines.length - 1] === "" ? lines.length - 1 : lines.length;
    const lead = at > 0 && !isBlank(lines[at - 1]) ? [""] : [];
    return { at, insert: [...lead, "## " + want, ...(b.blankAfterHeading ? [""] : []), ...item] };
  }

  const region: Region =
    (group && section.groups.find((g) => g.title === group)) ||
    (section.groups.length ? section.groups[section.groups.length - 1] : section);
  const inRegion = b.cards.filter((c) => c.line > region.start && c.line < region.end);
  if (inRegion.length) {
    const last = inRegion[inRegion.length - 1];
    return { at: last.line + last.span, insert: item };
  }
  let j = region.end - 1;
  while (j > region.start && isBlank(lines[j])) j--;
  const afterHeading = j === region.start;
  const lead = afterHeading ? (b.blankAfterHeading ? [""] : []) : [""];
  const at = j + 1;
  const trail = at < lines.length && !isBlank(lines[at]) ? [""] : [];
  return { at, insert: [...lead, ...item, ...trail] };
}

function removeLines(lines: string[], at: number, span: number): string[] {
  const out = [...lines.slice(0, at), ...lines.slice(at + span)];
  // Removing the only item between two blank lines leaves one blank, not two.
  if (at > 0 && isBlank(lines[at - 1]) && isBlank(lines[at + span]) && at + span < lines.length) {
    out.splice(at, 1);
  }
  return out;
}

/** One-line text: no line breaks inside a card. */
const oneLine = (text: string) => text.replace(/\s*\r?\n\s*/g, " ").trim();

export function addToInbox(src: string, text: string): string {
  const t = oneLine(text);
  if (!t) return src;
  const b = parseBacklog(src);
  const { at, insert } = placement(b, "inbox", [`- ${t}`], null, null);
  return join(b, [...b.lines.slice(0, at), ...insert, ...b.lines.slice(at)]);
}

export function editCard(src: string, card: Card, text: string): string {
  const b = parseBacklog(src);
  const t = oneLine(text);
  if (b.lines[card.line] !== card.raw) throw new Error("stale card");
  if (!t || t === card.text) return src;
  const lines = [...b.lines];
  lines[card.line] = card.raw.slice(0, card.textStart) + t;
  return join(b, lines);
}

function spliceMove(b: Board, card: Card, item: string[], target: Target): string {
  const before = target.before ?? null;
  const { at, insert } = placement(b, target.column, item, target.group ?? null, before);
  const lines = [...b.lines.slice(0, at), ...insert, ...b.lines.slice(at)];
  const from = at <= card.line ? card.line + insert.length : card.line;
  return join(b, removeLines(lines, from, card.span));
}

export interface Target {
  column: ColumnId;
  group?: string | null;
  /** Drop before this card; null means the end of the column (or group). */
  before?: Card | null;
}

export function moveCard(src: string, card: Card, target: Target): string {
  const b = parseBacklog(src);
  if (b.lines[card.line] !== card.raw) throw new Error("stale card");
  const before = target.before ?? null;
  if (before && before.line === card.line) return src;
  const item = b.lines.slice(card.line, card.line + card.span);
  const { at, insert } = placement(b, target.column, item, target.group ?? null, before);
  if (at === card.line + card.span && insert.length === item.length) return src;
  return spliceMove(b, card, item, target);
}

/** Remove a card's whole block: the item line and its continuation lines. */
export function deleteCard(src: string, card: Card): string {
  const b = parseBacklog(src);
  if (b.lines[card.line] !== card.raw) throw new Error("stale card");
  return join(b, removeLines(b.lines, card.line, card.span));
}

/** Change the `type` tag of a card that has an ID. */
export function setType(src: string, card: Card, type: string): string {
  const b = parseBacklog(src);
  if (b.lines[card.line] !== card.raw) throw new Error("stale card");
  if (!card.id || card.type === type) return src;
  const prefix = card.raw.slice(0, card.textStart);
  const next = card.type
    ? prefix.replace("`" + card.type + "`", "`" + type + "`")
    : prefix + "`" + type + "` ";
  const lines = [...b.lines];
  lines[card.line] = next + card.raw.slice(card.textStart);
  return join(b, lines);
}

/** Every ID used in a file, anywhere (Open, Parked, Milestones, changelog). */
function idsIn(src: string | null): string[] {
  if (!src) return [];
  const out: string[] = [];
  for (const line of src.split(/\r?\n/)) {
    const p = parseItem(line);
    if (p?.id) out.push(p.id);
  }
  return out;
}

export function idInUse(backlogSrc: string, changelogSrc: string | null, id: string): boolean {
  const want = id.toLowerCase();
  return [...idsIn(backlogSrc), ...idsIn(changelogSrc)].some((x) => x.toLowerCase() === want);
}

/** The next free ID for a letter: the highest number across both files, plus one. */
export function nextId(backlogSrc: string, changelogSrc: string | null, letter: string): string {
  let max = 0;
  for (const id of [...idsIn(backlogSrc), ...idsIn(changelogSrc)]) {
    const m = id.match(/^([A-Z]+)([0-9]+)/);
    if (m && m[1] === letter) max = Math.max(max, Number(m[2]));
  }
  return `${letter}${max + 1}`;
}

/** The ID letter most used by a group's items in Open (all Open items when the section has no groups). */
export function groupLetter(board: Board, group: string | null): string | null {
  const open = board.sections.find((s) => s.column === "open");
  const scoped = board.cards.filter(
    (c) => c.column === "open" && c.id && (open?.groups.length && group !== null ? c.group === group : true),
  );
  const count = new Map<string, number>();
  for (const c of scoped) {
    const letters = c.id!.match(/^[A-Z]+/)?.[0];
    if (letters) count.set(letters, (count.get(letters) ?? 0) + 1);
  }
  let best: string | null = null;
  for (const [l, n] of count) if (best === null || n > count.get(best)!) best = l;
  return best;
}

export interface Triaged {
  id: string;
  type: string;
  group: string | null;
  text: string;
}

/**
 * Turn an Inbox note into an item in Open: `- [ ] **ID** \`type\` text`, at
 * the end of its group, or before `before` when that card is in the group.
 */
export function triageCard(src: string, card: Card, t: Triaged, before: Card | null = null): string {
  const b = parseBacklog(src);
  if (b.lines[card.line] !== card.raw || card.column !== "inbox") throw new Error("stale card");
  const text = oneLine(t.text);
  if (!text) return src;
  const item = [`- [ ] **${t.id}** \`${t.type}\` ${text}`, ...card.extra.filter((l) => l.trim() !== "")];
  const anchor = before && before.column === "open" && before.group === t.group ? before : null;
  return spliceMove(b, card, item, { column: "open", group: t.group, before: anchor });
}

/** The `**Types:**` line of a backlog, if it has one. */
export function typesLine(board: Board): string | null {
  const line = board.lines.find((l) => /\*\*Types:?\*\*/.test(l));
  return line ? line.replace(/^[-*+]\s+/, "").trim() : null;
}

const brief = (s: string, n = 80) => {
  const t = s.replace(/\*\*|`/g, "").replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n) + "..." : t;
};

/** The prompt that asks the model to turn one raw Inbox line into an item. */
export function triagePrompt(board: Board, changelogSrc: string | null, line: string): string {
  const open = board.sections.find((s) => s.column === "open");
  const itemLine = (c: Card) => `  - ${c.id ?? "(no ID)"}: ${brief(c.text)}`;
  const parts: string[] = [
    "Turn this raw Inbox line from a project backlog into one backlog item: pick its type, pick its group, write it clearly in one plain line, and flag it if it duplicates an existing item.",
    `Inbox line: ${line.trim()}`,
  ];
  const types = typesLine(board);
  if (types) parts.push(types);
  if (open?.groups.length) {
    parts.push("Groups (use one of these names exactly) and their items:");
    for (const g of open.groups) {
      parts.push(`- ${g.title}`);
      parts.push(...board.cards.filter((c) => c.column === "open" && c.group === g.title).map(itemLine));
    }
  } else {
    parts.push("Open items (no groups, so group is null):");
    parts.push(...board.cards.filter((c) => c.column === "open").map(itemLine));
  }
  const done = changelogSrc ? parseChangelog(changelogSrc, 8) : [];
  if (done.length) {
    parts.push("Recently done:");
    parts.push(...done.map((d) => `  - ${d.id ?? d.title}: ${brief(d.text)}`));
  }
  parts.push(
    "letter is one capital letter for the ID, used only when the group has no IDs yet. duplicateOf is the ID of an existing item this repeats, or null.",
  );
  return parts.join("\n");
}

export interface TriageResult {
  type: string;
  group: string | null;
  text: string;
  letter: string;
  duplicateOf: string | null;
}

/** Read the model's answer, repairing anything out of range. */
export function parseTriage(json: string, groups: string[]): TriageResult {
  const v = JSON.parse(json) as Partial<TriageResult>;
  const type = TYPES.includes(v.type as (typeof TYPES)[number]) ? (v.type as string) : "feat";
  const group = groups.length ? (groups.includes(v.group ?? "") ? (v.group as string) : groups[0]) : null;
  const letter = /^[A-Z]$/.test(v.letter ?? "") ? (v.letter as string) : "X";
  const dup = typeof v.duplicateOf === "string" && isId(v.duplicateOf) ? v.duplicateOf : null;
  return { type, group, text: oneLine(String(v.text ?? "")), letter, duplicateOf: dup };
}

/** The latest `changelog.md` entries, in file order (newest first by the flow's format). */
export function parseChangelog(src: string, limit = 20): DoneEntry[] {
  const { lines } = splitLines(src);
  const fenced = fencedLines(lines);
  const out: DoneEntry[] = [];
  for (let i = 0; i < lines.length && out.length < limit; i++) {
    if (fenced[i]) continue;
    const parsed = parseItem(lines[i]);
    if (!parsed) continue;
    if (parsed.id) {
      out.push({ key: `${i}`, id: parsed.id, title: null, type: parsed.type, text: parsed.text });
      continue;
    }
    // Only top-level items with a bold heading count: other bullets are prose.
    const t = lines[i].startsWith(" ") ? null : parsed.text.match(TITLE_TYPE);
    if (t) out.push({ key: `${i}`, id: null, title: t[1], type: t[2] ?? null, text: parsed.text.slice(t[0].length) });
  }
  return out;
}
