/**
 * backlog.md as a board, without losing anything.
 *
 * The file layout is Develop/AGENTS.md section 3: `# Backlog`, then `## Inbox`,
 * `## Open items` and `## Parked`. Open items may hold `### M<n> <name>`
 * milestones, each with a `Goal:` line. An item is `- **T12** \`bug\` Title`
 * with an indented body that ends in `Done when:`.
 *
 * The file stays a list of lines. Parsing only points at the lines that are
 * cards; every edit splices those lines and leaves every other byte alone:
 * headings, goal lines, blank lines, code fences, line endings.
 */

import { ruleLine, type AcceptedRule } from "./proposals";

export type ColumnId = "inbox" | "open" | "parked";

/** Board columns backed by backlog.md, in file order. Done comes from changelog.md. */
export const COLUMNS: { id: ColumnId; title: string; section: string }[] = [
  { id: "inbox", title: "Inbox", section: "Inbox" },
  { id: "open", title: "Open", section: "Open items" },
  { id: "parked", title: "Parked", section: "Parked" },
];

/**
 * The columns the board shows: the three of the file, plus two it derives. `wip` holds the Open
 * items the runner is working on; `needs` holds the Open items whose last `Question:` has no
 * `Answer:`. Neither is a section of backlog.md. T7 builds the Needs you column on this.
 */
export type BoardColumn = ColumnId | "wip" | "needs";

/** The canonical section order, used only to place a section that is missing. */
const SECTION_ORDER = ["inbox", "open items", "parked"];

const ALIASES: Record<string, ColumnId> = {
  inbox: "inbox",
  "open items": "open",
  parked: "parked",
};

export interface Card {
  /** Stable for one parse: line number plus text. */
  key: string;
  column: ColumnId;
  /** The `### M<n> <name>` milestone heading the card sits under, if any. */
  group: string | null;
  /** First line of the card. */
  line: number;
  /** Number of lines: the item and its indented continuation lines. */
  span: number;
  raw: string;
  id: string | null;
  type: string | null;
  /** The editable text, after the bullet, ID and type. */
  text: string;
  /** Where `text` starts in `raw`. */
  textStart: number;
  /** Continuation lines, as written. */
  extra: string[];
  /** The title is `text`; the body is the continuation lines without their indent. */
  body: string;
}

export interface Region {
  title: string;
  /** Heading line. */
  start: number;
  /** The last line of the heading itself: the heading, or its `Goal:` line. */
  head: number;
  /** First line after the region. */
  end: number;
  /** The text of the `Goal:` line under a milestone heading. */
  goal: string | null;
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
  /** The line number in changelog.md: unique within one read of the file. */
  key: string;
  /** Stable across edits: the ID, else `line:<hash of the text>`. */
  ratingKey: string;
  id: string | null;
  /** The title of a finished item: `Title` in `- **T9** \`bug\` Title: sentence.` */
  title: string | null;
  type: string | null;
  /** The sentence after the title; for a dropped item, why it was dropped. */
  text: string;
  /** The heading it sits under: `Unreleased` or `1.0 (2026-12-20)`; null above the first heading. */
  heading: string | null;
  /** A `- **T5** dropped: sentence.` line. */
  dropped: boolean;
}

/** FNV-1a, 32 bits, as hex: a short stable name for a line of text. */
function textHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

const ITEM = /^([-*+]) /;
const ID_TYPE = /^\*\*([^*]+)\*\*\s+(?:`([^`]+)`\s+)?/;
const ID_FORMAT = /^T[0-9]+$/;

/** An item ID: `T` and a number (`T12`). */
export const isId = (s: string) => ID_FORMAT.test(s);

export const TYPES = ["bug", "feat", "ux", "chore"] as const;
const FENCE = /^\s*(```|~~~)/;

const isBlank = (s: string | undefined) => s === undefined || s.trim() === "";

const indentOf = (s: string) => s.match(/^\s*/)![0];

/** Continuation lines as plain text: the shared indent removed. */
function bodyOf(extra: string[]): string {
  if (!extra.length) return "";
  const cut = Math.min(...extra.map((l) => indentOf(l).length));
  return extra.map((l) => l.slice(cut).trimEnd()).join("\n");
}

/**
 * Body text as continuation lines: each non-blank line indented by `indent`,
 * keeping any deeper indent the line has (sub-bullets). A blank line would
 * end the item, so blank lines are dropped.
 */
function bodyLines(body: string, indent = "  "): string[] {
  return body
    .split(/\r?\n/)
    .filter((l) => l.trim() !== "")
    // A line opening with ``` or ~~~ would start a code fence and hide every
    // card below it, so its first mark is escaped.
    .map((l) => indent + l.trimEnd().replace(/^(\s*)(`|~)(?=\2\2)/, "$1\\$2"));
}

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

function parseItem(raw: string): Pick<Card, "id" | "type" | "text" | "textStart"> | null {
  const m = raw.match(ITEM);
  if (!m) return null;
  let pos = m[0].length;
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
  return { id, type, text: raw.slice(pos), textStart: pos };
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
        section = { title, start: i, head: i, goal: null, end: lines.length, column: ALIASES[title.toLowerCase()] ?? null, groups: [] };
        sections.push(section);
      }
      return;
    }
    const h3 = l.match(/^###+ +(.+?)\s*$/);
    if (h3 && section) {
      closeGroup(i);
      const goal = lines[i + 1]?.match(/^Goal: ?(.*)$/);
      group = { title: h3[1], start: i, head: goal ? i + 1 : i, goal: goal ? goal[1] : null, end: section.end };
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
        body: bodyOf(lines.slice(i + 1, i + span)),
        ...parsed,
      });
      i += span - 1;
    }
  }

  // Follow the file's habit for a blank line between a heading and its first item.
  let blankAfterHeading = true;
  for (const c of cards) {
    if (/^#|^Goal: /.test(lines[c.line - 1] ?? "")) {
      blankAfterHeading = false;
      break;
    }
    let j = c.line - 1;
    while (j >= 0 && isBlank(lines[j])) j--;
    if (j < c.line - 1 && /^#|^Goal: /.test(lines[j] ?? "")) break;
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

  // A milestone, or else the items above the first milestone heading (all of a section that has none).
  const first = section.groups[0];
  const region: Region =
    (group && section.groups.find((g) => g.title === group)) ||
    (first ? { ...section, end: first.start } : section);
  const inRegion = b.cards.filter((c) => c.line > region.start && c.line < region.end);
  if (inRegion.length) {
    const last = inRegion[inRegion.length - 1];
    return { at: last.line + last.span, insert: item };
  }
  let j = region.end - 1;
  while (j > region.head && isBlank(lines[j])) j--;
  const afterHeading = j === region.head;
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

/** Split typed text into a title (the first line) and a body (the rest). */
export function splitTitle(text: string): { title: string; body: string } {
  const [first, ...rest] = text.trim().split(/\r?\n/);
  return { title: oneLine(first ?? ""), body: rest.join("\n").trim() };
}

/** What an item needs to be written into the file. */
export interface NewItem {
  type: string;
  /** Three to eight words, one line. */
  title: string;
  /** What and why, in one to three sentences. */
  body: string;
  /** The check that proves the item: the text after `Done when:`. */
  doneWhen: string;
}

/** The lines of an item: the title line, the body, then `Done when:`. */
export function itemLines(id: string, item: NewItem): string[] {
  const done = oneLine(item.doneWhen);
  return [`- **${id}** \`${item.type}\` ${oneLine(item.title)}`, ...bodyLines(item.body), ...(done ? [`  Done when: ${done}`] : [])];
}

/** A new Inbox item with the next free ID, at the end of Inbox. */
export function addToInbox(src: string, changelogSrc: string | null, item: NewItem): string {
  if (!oneLine(item.title)) return src;
  const b = parseBacklog(src);
  const { at, insert } = placement(b, "inbox", itemLines(nextId(src, changelogSrc), item), null, null);
  return join(b, [...b.lines.slice(0, at), ...insert, ...b.lines.slice(at)]);
}

/**
 * Set a card's title, and its body when `body` is given. An unchanged body
 * keeps its lines byte for byte; a changed one is rewritten with the card's
 * indent.
 */
export function editCard(src: string, card: Card, title: string, body?: string): string {
  const b = parseBacklog(src);
  const t = oneLine(title);
  if (b.lines[card.line] !== card.raw) throw new Error("stale card");
  if (!t) return src;
  const sameBody = body === undefined || body.trim() === card.body.trim();
  if (t === card.text && sameBody) return src;
  const head = card.raw.slice(0, card.textStart) + t;
  const extra = sameBody ? card.extra : bodyLines(body!,(card.extra[0] && indentOf(card.extra[0])) || "  ");
  return join(b, [...b.lines.slice(0, card.line), head, ...extra, ...b.lines.slice(card.line + card.span)]);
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

/** Every item ID used in a file: item lines in backlog.md, entries in changelog.md. */
function idsIn(src: string | null): string[] {
  if (!src) return [];
  const out: string[] = [];
  const lines = src.split(/\r?\n/);
  const fenced = fencedLines(lines);
  lines.forEach((line, i) => {
    if (fenced[i]) return;
    const id = parseItem(line)?.id;
    if (id) out.push(id);
  });
  return out;
}

export function idInUse(backlogSrc: string, changelogSrc: string | null, id: string): boolean {
  const want = id.toLowerCase();
  return [...idsIn(backlogSrc), ...idsIn(changelogSrc)].some((x) => x.toLowerCase() === want);
}

/** The next free ID: `T` and one more than the highest number across both files. An ID is never reused. */
export function nextId(backlogSrc: string, changelogSrc: string | null): string {
  let max = 0;
  for (const id of [...idsIn(backlogSrc), ...idsIn(changelogSrc)]) max = Math.max(max, Number(id.slice(1)));
  return `T${max + 1}`;
}

export interface Triaged {
  id: string;
  type: string;
  group: string | null;
  /** The title: about 3 to 8 words, one line. */
  text: string;
  /** The body, written as indented lines under the title. Empty keeps the note's own lines. */
  body?: string;
}

/**
 * Turn an Inbox note into an item in Open: `- **ID** \`type\` title` and its body, at
 * the end of its milestone, or before `before` when that card is in the same one.
 * T8 removes the triage this serves.
 */
export function triageCard(src: string, card: Card, t: Triaged, before: Card | null = null): string {
  const b = parseBacklog(src);
  if (b.lines[card.line] !== card.raw || card.column !== "inbox") throw new Error("stale card");
  const text = oneLine(t.text);
  if (!text) return src;
  const body = t.body?.trim() ? bodyLines(t.body) : card.extra.filter((l) => l.trim() !== "");
  const item = [`- **${t.id}** \`${t.type}\` ${text}`, ...body];
  const anchor = before && before.column === "open" && before.group === t.group ? before : null;
  return spliceMove(b, card, item, { column: "open", group: t.group, before: anchor });
}

/** Whether the item's last `Question:` line has no `Answer:` after it: it is not built until Amit answers. */
export function waiting(card: Pick<Card, "extra">): boolean {
  const at = (re: RegExp) => card.extra.reduce((n, l, i) => (re.test(l.trim()) ? i : n), -1);
  return at(/^Question:/) > at(/^Answer:/);
}

/** The `**Types:**` line of a backlog, if it has one. */
export function typesLine(board: Board): string | null {
  const line = board.lines.find((l) => /\*\*Types:?\*\*/.test(l));
  return line ? line.replace(/^[-*+]\s+/, "").trim() : null;
}

// ----- model and effort per card -----

export const MODELS = ["haiku", "sonnet", "opus", "fable"] as const;
export const EFFORTS = ["low", "medium", "high"] as const;
export type Model = (typeof MODELS)[number];
export type Effort = (typeof EFFORTS)[number];
export const DEFAULT_MODEL: Model = "sonnet";
export const DEFAULT_EFFORT: Effort = "medium";

/** The key under which a project's own default is stored, beside the card IDs. */
export const PROJECT_KEY = "*";

/** What is stored for one card; a missing field means the project default. */
export interface CardSetting {
  model?: Model;
  effort?: Effort;
}

export type CardSettings = Record<string, CardSetting>;

/** How to pick a model and effort; used by triage and by Suggest models. The Fable sentence: AMIT SAYS 2026-12-06. */
export const MODEL_RULE =
  "easy work (a typo, rename, copy change, small style tweak, a single file) is haiku with low effort; a standard bounded feature or fix is sonnet with medium effort; hard work (security, migrations, concurrency, architecture, changes across the whole code) is opus with high effort. Never suggest fable: it is chosen by hand only.";

const asModel = (v: unknown): Model | undefined => MODELS.find((m) => m === v);
const asEffort = (v: unknown): Effort | undefined => EFFORTS.find((e) => e === v);

/** A model and effort from the model's answer, repairing anything out of range. */
export function repairSetting(model: unknown, effort: unknown): { model: Model; effort: Effort } {
  return { model: asModel(model) ?? DEFAULT_MODEL, effort: asEffort(effort) ?? DEFAULT_EFFORT };
}

/** The project's default model and effort: its stored default, else Baton's. */
export function projectSetting(settings: CardSettings): { model: Model; effort: Effort } {
  const p = settings[PROJECT_KEY];
  return { model: asModel(p?.model) ?? DEFAULT_MODEL, effort: asEffort(p?.effort) ?? DEFAULT_EFFORT };
}

/** The setting for an ID, matched without regard to case; a missing field falls back to the project default.
 * `explicit` is false when nothing is stored for the card itself. */
export function settingFor(settings: CardSettings, id: string | null): { model: Model; effort: Effort; explicit: boolean } {
  const key = id && id !== PROJECT_KEY ? Object.keys(settings).find((k) => k.toLowerCase() === id.toLowerCase()) : undefined;
  const found = key ? settings[key] : undefined;
  const base = projectSetting(settings);
  return { model: asModel(found?.model) ?? base.model, effort: asEffort(found?.effort) ?? base.effort, explicit: !!(found?.model || found?.effort) };
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "Sonnet · medium". */
export const settingLabel = (model: string, effort: string) => `${capital(model)} \u00b7 ${effort}`;

/** Open cards that have an ID and no stored setting. */
export function unsetCards(board: Board, settings: CardSettings, isLive: (c: Card) => boolean = () => false): Card[] {
  return board.cards.filter((c) => c.column === "open" && c.id && !isLive(c) && !settingFor(settings, c.id).explicit);
}

/** The rule, then this project's accepted results, one line each. */
const ruleText = (rules: AcceptedRule[]) => [MODEL_RULE, ...rules.map(ruleLine)].join("\n");

/** The prompt that asks the model for a model and effort per card. `rules` are the project's accepted model rules. */
export function suggestPrompt(cards: Card[], rules: AcceptedRule[] = []): string {
  return [
    "Pick the Claude model and effort level that should implement each of these backlog items.",
    `Rule: ${ruleText(rules)}`,
    "Items:",
    ...cards.map((c) => `- ${c.id}: ${c.type ? `(${c.type}) ` : ""}${brief(c.text)}${c.body ? ` (${brief(c.body, 160)})` : ""}`),
    "Answer with one entry per item, using its ID exactly.",
  ].join("\n");
}

/** Read the answer: only IDs that were asked about, each repaired. */
export function parseSuggestions(json: string, ids: string[]): Record<string, { model: Model; effort: Effort }> {
  const v = JSON.parse(json) as { items?: { id?: string; model?: string; effort?: string }[] };
  const out: Record<string, { model: Model; effort: Effort }> = {};
  for (const it of v.items ?? []) {
    const id = ids.find((x) => x.toLowerCase() === String(it.id ?? "").toLowerCase());
    if (id && !out[id]) out[id] = repairSetting(it.model, it.effort);
  }
  return out;
}

export interface CardEdit {
  title: string;
  body: string;
  /** Set only for a card with an ID. */
  type?: string;
  /** Set only to move the card to another group of Open. */
  group?: string | null;
}

/**
 * Every change from the card editor, composed on one source string so it is
 * one write: title and body, then type, then the move to the end of a group.
 */
export function saveCard(src: string, card: Card, edit: CardEdit, withBody = true): string {
  let out = editCard(src, card, edit.title, withBody ? edit.body : undefined);
  const again = () => {
    const c = parseBacklog(out).cards.find((x) => x.line === card.line);
    if (!c) throw new Error("stale card");
    return c;
  };
  if (edit.type && card.id && edit.type !== card.type) out = setType(out, again(), edit.type);
  if (edit.group !== undefined && edit.group !== card.group && card.column === "open") {
    out = moveCard(out, again(), { column: "open", group: edit.group });
  }
  return out;
}

const brief = (s: string, n = 80) => {
  const t = s.replace(/\*\*|`/g, "").replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n) + "..." : t;
};

/** The prompt that asks the model to turn one raw Inbox line into an item. */
export function triagePrompt(board: Board, changelogSrc: string | null, note: string, rules: AcceptedRule[] = []): string {
  const open = board.sections.find((s) => s.column === "open");
  const itemLine = (c: Card) => `  - ${c.id ?? "(no ID)"}: ${brief(c.text)}`;
  const parts: string[] = [
    "Turn this raw Inbox note from a project backlog into one backlog item: pick its type, pick its group, write a short title and a body, and flag it if it duplicates an existing item.",
    "title is a plain title of about 3 to 8 words on one line, without the ID or type. body says what to do and why in plain words, keeping every detail from the note: one to four short lines separated by newlines, no blank lines.",
    `Inbox note: ${note.trim()}`,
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
    parts.push(...done.map((d) => `  - ${d.id ?? d.title ?? d.type ?? "done"}: ${brief(d.text)}`));
  }
  parts.push(
    "duplicateOf is the ID of an existing item this repeats, or null.",
    `model and effort: ${ruleText(rules)}`,
  );
  return parts.join("\n");
}

export interface TriageResult {
  type: string;
  group: string | null;
  model: Model;
  effort: Effort;
  /** The title. */
  text: string;
  body: string;
  duplicateOf: string | null;
}

/** Read the model's answer, repairing anything out of range. */
export function parseTriage(json: string, groups: string[]): TriageResult {
  const v = JSON.parse(json) as Partial<TriageResult> & { title?: string };
  const type = TYPES.includes(v.type as (typeof TYPES)[number]) ? (v.type as string) : "feat";
  const group = groups.length ? (groups.includes(v.group ?? "") ? (v.group as string) : groups[0]) : null;
  const dup = typeof v.duplicateOf === "string" && isId(v.duplicateOf) ? v.duplicateOf : null;
  const body = String(v.body ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .join("\n");
  const { model, effort } = repairSetting(v.model, v.effort);
  return { type, group, model, effort, text: oneLine(String(v.title ?? v.text ?? "")), body, duplicateOf: dup };
}

/** `## Unreleased` or `## 1.0 (2026-12-20)`: the text after `## `. */
const HEADING = /^## +(.+?)\s*$/;
/** A finished item: `- **T9** \`bug\` Title: one sentence.` */
const LANDED = /^- \*\*(T[0-9]+)\*\* `([^`]+)` (.+?): (.+)$/;
/** A dropped item: `- **T5** dropped: why.` */
const DROPPED = /^- \*\*(T[0-9]+)\*\* dropped: (.+)$/;

/** The `changelog.md` entries, in file order (newest first, `## Unreleased` on top). */
export function parseChangelog(src: string, limit = 20): DoneEntry[] {
  const { lines } = splitLines(src);
  const fenced = fencedLines(lines);
  const out: DoneEntry[] = [];
  const used = new Set<string>();
  let heading: string | null = null;
  for (let i = 0; i < lines.length && out.length < limit; i++) {
    if (fenced[i]) continue;
    const h = lines[i].match(HEADING);
    if (h) {
      heading = h[1];
      continue;
    }
    const landed = lines[i].match(LANDED);
    const dropped = landed ? null : lines[i].match(DROPPED);
    // Anything else (nested bullets, prose) is not an entry.
    if (!landed && !dropped) continue;
    const id = (landed ?? dropped)![1];
    const text = landed ? landed[4] : dropped![2];
    // An ID is used once, so it is the key; a repeat falls back to the text.
    const keys = [id, `line:${textHash(lines[i].trim())}`];
    const ratingKey = keys.find((k) => !used.has(k)) ?? keys[keys.length - 1];
    used.add(ratingKey);
    out.push({ key: `${i}`, ratingKey, id, title: landed ? landed[3] : null, type: landed ? landed[2] : null, text, heading, dropped: !!dropped });
  }
  return out;
}

/** `1.0 (2026-12-20)` -> the date. */
const VERSION_DATE = /\((\d{4}-\d{2}-\d{2})\)\s*$/;

const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/**
 * How much is finished: every `changelog.md` entry, and those whose version heading is dated
 * today or in the last seven days. Entries under `## Unreleased` have no date and count in the total only.
 */
export function doneStats(src: string, now = new Date()): { total: number; today: number; week: number } {
  const today = isoDay(now);
  const weekStart = isoDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6));
  const out = { total: 0, today: 0, week: 0 };
  for (const entry of parseChangelog(src, Infinity)) {
    const day = entry.heading?.match(VERSION_DATE)?.[1] ?? null;
    out.total += 1;
    if (day === today) out.today += 1;
    if (day !== null && day >= weekStart && day <= today) out.week += 1;
  }
  return out;
}

/** The key Baton stores a card's created time under; matches `created::key_of` in Rust. */
export function cardKey(card: Pick<Card, "id" | "raw">): string {
  if (card.id) return card.id;
  const rest = card.raw.trimStart().replace(/^[-*+] /, "");
  return `note:${rest.trim()}`;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "3 Dec, 19:08"; the year is added when it is not this year. `long` gives "3 December 2026, 19:08". */
export function formatCreated(seconds: number, long = false, now = new Date()): string {
  const d = new Date(seconds * 1000);
  const month = d.toLocaleString("en-GB", { month: long ? "long" : "short" });
  const year = long || d.getFullYear() !== now.getFullYear() ? ` ${d.getFullYear()}` : "";
  return `${d.getDate()} ${month}${year}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
