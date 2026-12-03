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
  type: string | null;
  text: string;
}

const ITEM = /^([-*+]) (?:\[([ xX])\] )?/;
const ID_TYPE = /^\*\*([^*]+)\*\*\s+(?:`([^`]+)`\s+)?/;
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
  if (t) {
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
  const lines = [...b.lines.slice(0, at), ...insert, ...b.lines.slice(at)];
  const from = at <= card.line ? card.line + insert.length : card.line;
  return join(b, removeLines(lines, from, card.span));
}

/** The latest `changelog.md` entries, in file order (newest first by the flow's format). */
export function parseChangelog(src: string, limit = 20): DoneEntry[] {
  const { lines } = splitLines(src);
  const fenced = fencedLines(lines);
  const out: DoneEntry[] = [];
  for (let i = 0; i < lines.length && out.length < limit; i++) {
    if (fenced[i]) continue;
    const parsed = parseItem(lines[i]);
    if (!parsed || !parsed.id) continue;
    out.push({ key: `${i}`, id: parsed.id, type: parsed.type, text: parsed.text });
  }
  return out;
}
