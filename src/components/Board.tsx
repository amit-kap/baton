import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  ArrowUpToLine,
  Ban,
  Circle,
  CircleAlert,
  CirclePause,
  CircleCheck,
  CircleDashed,
  CircleDot,
  Columns3,
  Cpu,
  FolderInput,
  FolderOpen,
  Gauge,
  Inbox,
  MessageSquareReply,
  OctagonX,
  Pause,
  Pencil,
  Plus,
  RotateCcw,
  Sparkles,
  Tag,
  Trash2,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@amit-kap/glaze/components/button";
import { Kbd } from "@amit-kap/glaze/components/kbd";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup, useGroupRef } from "@amit-kap/glaze/components/resizable";
import { Badge } from "@amit-kap/glaze/components/badge";
import { Spinner } from "@amit-kap/glaze/components/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@amit-kap/glaze/components/tooltip";
import { toast } from "@amit-kap/glaze/components/toast";
import { cn } from "@amit-kap/glaze/lib/utils";
import {
  COLUMNS,
  EFFORTS,
  MODELS,
  TYPES,
  addToInbox,
  deleteCard,
  doneStats,
  moveCard,
  parseBacklog,
  parseChangelog,
  parseSuggestions,
  parseTriage,
  saveCard,
  setType,
  settingFor,
  settingLabel,
  suggestPrompt,
  triageCard,
  triagePrompt,
  unsetCards,
  waiting,
  type Card,
  type CardEdit,
  type BoardColumn,
  type ColumnId,
  type DoneEntry,
  type Triaged,
  type TriageResult,
  cardKey,
  splitTitle,
} from "../lib/backlog";
import { openPath, type Current, setCardModel, setCardModels, suggestModels, triage, modelRules } from "../lib/api";
import { useCardModels } from "../lib/useCardModels";
import { useCardCreated } from "../lib/useCardCreated";
import { useCardUpdated } from "../lib/useCardUpdated";
import { LiveGlyph } from "./ui/LiveGlyph";
import type { Ratings, RatingPatch } from "../lib/ratings";
import { CardView } from "./CardView";
import { CardDialog, type DialogTarget, type Setting, type Spot } from "./CardDialog";
import { SuggestDialog, type Suggestions } from "./SuggestDialog";
import type { MenuEntry } from "./CardMenu";
import { errorToast } from "../lib/notify";

interface Props {
  backlog: string;
  changelog: string | null;
  /** Runs an edit on the latest backlog.md; resolves true when the file was written. */
  apply: (edit: (src: string) => string) => Promise<boolean>;
  /** The project folder. */
  dir: string;
  /** Stop the runner's current item now. */
  onStopNow?: () => void;
  /** The items the runner is working on: shown in WIP, fixed in place, each with its step and since when. */
  running?: Current[];
  /** Where in the top bar the board's own button goes. */
  actionsSlot?: HTMLElement | null;
  onAnswer?: (id: string, answer: string) => Promise<void>;
  /** Ratings of Done items by rating key, and how to change one (`null` removes it). */
  ratings?: Ratings;
  onRate?: (key: string, patch: RatingPatch | null) => void;
}

interface Drop {
  column: BoardColumn;
  group: string | null;
  beforeKey: string | null;
}

type Triage = { status: "loading"; spot: Spot } | { status: "proposal"; card: Card; spot: Spot; result: TriageResult };

/** Which drops are allowed: Inbox, Open and Parked trade cards; WIP, Needs input and Done are derived and take none. */
const MOVES: Record<ColumnId, BoardColumn[]> = {
  inbox: ["inbox", "open", "parked"],
  open: ["inbox", "open", "parked"],
  parked: ["inbox", "open", "parked"],
};

const firstWords = (s: string) => {
  const t = s.replace(/\*\*|`/g, "").trim();
  return t.length > 32 ? t.slice(0, 32).trimEnd() + "..." : t;
};

interface Lane {
  group: string | null;
  cards: Card[];
}

type HeaderId = BoardColumn | "done";

const STATUS: Record<HeaderId, LucideIcon> = {
  inbox: CircleDashed,
  open: Circle,
  wip: CircleDot,
  done: CircleCheck,
  needs: CircleAlert,
  parked: CirclePause,
};

/** Left to right. */
const ORDER: HeaderId[] = ["inbox", "open", "wip", "done", "needs", "parked"];
const EQUAL = Object.fromEntries(ORDER.map((id) => [id, 100 / ORDER.length]));
const WIDTHS_KEY = "baton.columns";


/** The column widths Amit last dragged to, if any. */
function savedWidths(): Record<string, number> | undefined {
  try {
    const v = JSON.parse(localStorage.getItem(WIDTHS_KEY) ?? "null");
    return v && ORDER.every((id) => typeof v[id] === "number") ? v : undefined;
  } catch {
    return undefined;
  }
}

const uneven = (l: Record<string, number> | undefined) => !!l && ORDER.some((id) => Math.abs((l[id] ?? 0) - 100 / ORDER.length) > 0.5);

const COLUMN = "status-surface flex h-full min-w-0 flex-col rounded-lg transition-shadow duration-(--duration-fast)";
// Lanes (groups) sit 16 px apart, cards inside a lane 8 px apart.
const LIST = "flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-2 pt-0 [scrollbar-width:thin]";

/** `children`: the column's own action, at the end of the header. */
function ColumnHeader({ id, title, count, live, children }: { id: HeaderId; title: string; count: number; live?: boolean; children?: ReactNode }) {
  const Icon = STATUS[id];
  return (
    <div className="flex h-10 shrink-0 items-center gap-2 pr-2 pl-3">
      {live ? <LiveGlyph className="mx-0.5 text-status" /> : <Icon size={16} aria-hidden className="shrink-0 text-status" />}
      <h2 className="min-w-0 truncate text-sm font-medium">{title}</h2>
      <Badge variant="status" className="rounded-full tabular-nums">{count}</Badge>
      {children && <span className="ml-auto flex shrink-0 items-center">{children}</span>}
    </div>
  );
}

// On a tinted column the muted grey falls just under 4.5:1 in light mode, so text set straight on a column is a shade stronger.
const Empty = () => <p className="px-2 py-6 text-center text-sm text-foreground/70">No items</p>;

/** A question the runner left for Amit under an item. */
const QUESTION = /^\s*Question:/i;

const Indicator = () => <div className="shrink-0 rounded-full border-t-2 border-status" />;

const NONE: Current[] = [];
const NO_RATINGS: Ratings = {};

export function Board({ backlog, changelog, apply, dir, onStopNow, running = NONE, actionsSlot = null, onAnswer, ratings = NO_RATINGS, onRate }: Props) {
  const board = useMemo(() => parseBacklog(backlog), [backlog]);
  const done = useMemo(() => (changelog ? parseChangelog(changelog, Infinity) : []), [changelog]);
  const finished = useMemo(() => (changelog ? doneStats(changelog) : { total: 0, today: 0, week: 0 }), [changelog]);
  const groupRef = useGroupRef();
  const [initialWidths] = useState(savedWidths);
  const [widths, setWidths] = useState(initialWidths);
  const equalWidths = () => groupRef.current?.setLayout(EQUAL);
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [drop, setDrop] = useState<Drop | null>(null);
  const [triages, setTriages] = useState<Record<string, Triage>>({});
  const settings = useCardModels(dir);
  const [created, remember, createdLoaded] = useCardCreated(dir);
  // An item that appears without a time (typed into backlog.md by hand, not yet committed): it was created now.
  useEffect(() => {
    if (!createdLoaded) return;
    const now = Math.floor(Date.now() / 1000);
    const missing: Record<string, number> = {};
    for (const c of board.cards) {
      const k = cardKey(c);
      if (k !== "note:" && !(k in created)) missing[k] = now;
    }
    if (Object.keys(missing).length) remember(missing);
  }, [board, created, createdLoaded, remember]);
  const updated = useCardUpdated(dir, board, created, createdLoaded);
  const [dialog, setDialog] = useState<DialogTarget | null>(null);
  const [suggest, setSuggest] = useState<{ status: "loading" } | { status: "ready"; items: Suggestions } | null>(null);

  /** The run working on this card now, if any. */
  const runOf = (c: Card) =>
    c.column === "open" && c.id ? running.find((r) => r.itemId.toLowerCase() === c.id!.toLowerCase()) ?? null : null;
  const isLive = (c: Card) => !!runOf(c);
  const lanes = (column: BoardColumn): Lane[] => {
    const cards =
      column === "wip"
        ? board.cards.filter((c) => c.column === "open" && isLive(c)).map((c) => ({ ...c, group: null }))
        : column === "needs"
          ? board.cards.filter((c) => c.column === "open" && waiting(c) && !isLive(c)) // T7
          : board.cards.filter((c) => c.column === column && !isLive(c) && !(column === "open" && waiting(c)));
    const section = board.sections.find((s) => s.column === (column === "wip" || column === "needs" ? "open" : column));
    const ungrouped = cards.filter((c) => c.group === null);
    const out: Lane[] = ungrouped.length || !section?.groups.length ? [{ group: null, cards: ungrouped }] : [];
    for (const g of section?.groups ?? []) out.push({ group: g.title, cards: cards.filter((c) => c.group === g.title) });
    return out;
  };

  /** Where a card dropped on the bare column goes: the milestones are only for a drop on their own lane. */
  const lastGroup = (_column: BoardColumn) => null;

  const setDropIfChanged = (d: Drop) =>
    setDrop((cur) => (cur && cur.column === d.column && cur.group === d.group && cur.beforeKey === d.beforeKey ? cur : d));

  const dragged = board.cards.find((c) => c.key === dragKey) ?? null;
  const accepts = (column: BoardColumn) => !dragged || MOVES[dragged.column].includes(column);

  /** Whether this column takes the drag; if not, the cursor says so and no indicator shows. */
  const allow = (e: React.DragEvent, column: BoardColumn) => {
    if (accepts(column)) return true;
    e.dataTransfer.dropEffect = "none";
    setDrop(null);
    return false;
  };

  const overCard = (e: React.DragEvent, column: BoardColumn, lane: Lane, i: number) => {
    if (!dragKey) return;
    if (!allow(e, column)) return e.stopPropagation();
    e.preventDefault();
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const upper = e.clientY < rect.top + rect.height / 2;
    const before = upper ? lane.cards[i] : lane.cards[i + 1] ?? null;
    setDropIfChanged({ column, group: lane.group, beforeKey: before?.key ?? null });
  };

  const commitDrop = () => {
    const card = board.cards.find((c) => c.key === dragKey);
    const target = drop;
    setDragKey(null);
    setDrop(null);
    if (!card || !target || !MOVES[card.column].includes(target.column)) return;
    const before = board.cards.find((c) => c.key === target.beforeKey) ?? null;
    if (card.column === "inbox" && target.column === "open" && !card.id) {
      startTriage(card, { group: target.group, beforeRaw: before?.raw ?? null });
      return;
    }
    apply((src) => moveCard(src, card, { column: target.column as ColumnId, group: target.group, before }));
  };

  // ----- triage -----

  const openGroups = board.sections.find((s) => s.column === "open")?.groups.map((g) => g.title) ?? [];

  const startTriage = async (card: Card, spot: Spot) => {
    if (triages[card.raw]) return;
    setTriages((t) => ({ ...t, [card.raw]: { status: "loading", spot } }));
    try {
      const rules = await modelRules(dir).catch(() => []);
      const json = await triage(dir, triagePrompt(board, changelog, card.body ? `${card.text}\n${card.body}` : card.text, rules));
      const result = parseTriage(json, openGroups);
      setTriages((t) => ({ ...t, [card.raw]: { status: "proposal", card, spot, result } }));
    } catch (e) {
      clearTriage(card);
      errorToast("Could not triage", e);
    }
  };

  const clearTriage = (card: Card) =>
    setTriages((t) => {
      const { [card.raw]: _, ...rest } = t;
      return rest;
    });

  const acceptTriage = (card: Card, spot: Spot, t: Triaged, setting: Setting) => {
    // Before the write: the new ID keeps the note's time.
    remember({ [t.id]: created[cardKey(card)] ?? Math.floor(Date.now() / 1000) });
    apply((src) => {
      const b = parseBacklog(src);
      const fresh = b.cards.find((c) => c.column === "inbox" && c.raw === card.raw);
      if (!fresh) throw new Error("stale card");
      const before = spot.beforeRaw ? b.cards.find((c) => c.column === "open" && c.raw === spot.beforeRaw) ?? null : null;
      return triageCard(src, fresh, t, before);
    }).then((ok) => {
      if (!ok) return;
      clearTriage(card);
      setCardModel(dir, t.id, setting.model, setting.effort).catch((e) => errorToast("Could not save the model", e));
    });
  };

  // ----- the card dialog -----

  const columnTitle = (c: BoardColumn) => COLUMNS.find((x) => x.id === c)?.title ?? (c === "wip" ? "WIP" : "Needs input");

  const openCard = (card: Card, column: BoardColumn, live: boolean, focusAnswer = false) => {
    const run = runOf(card);
    if (live && run) {
      const { model, effort } = settingFor(settings, card.id);
      setDialog({
        kind: "view",
        id: card.id,
        type: card.type,
        column: "In progress",
        title: card.text,
        body: card.body,
        notes: [],
        setting: { model, effort },
        created: created[cardKey(card)],
        updated: updated[cardKey(card)],
        running: { phase: run.phase, attempt: run.attempt, since: run.startedAt, detail: run.detail },
      });
    } else {
      setDialog({ kind: "edit", card, column, focusAnswer });
    }
  };

  const openDone = (d: DoneEntry) =>
    setDialog({ kind: "view", id: d.id, type: d.type, column: "Done", title: d.title ?? d.text, body: d.title ? d.text : "", notes: [], created: d.id ? created[d.id] : undefined, ratingKey: d.ratingKey });

  /** Resolves true when everything was written, so the dialog may close. */
  const saveEdit = async (card: Card, edit: CardEdit, withBody: boolean, setting: Setting | null): Promise<boolean> => {
    let textChanged = true;
    try {
      textChanged = saveCard(backlog, card, edit, withBody) !== backlog;
    } catch {
      // A stale card: let apply report it.
    }
    // A note's key is its text: carry its created time over to the new text, before the write.
    const was = created[cardKey(card)];
    if (textChanged && !card.id && was) {
      try {
        const fresh = parseBacklog(saveCard(backlog, card, edit, withBody)).cards.find((c) => c.line === card.line);
        if (fresh) remember({ [cardKey(fresh)]: was });
      } catch {
        // Stale: nothing to carry.
      }
    }
    if (textChanged && !(await apply((src) => saveCard(src, card, edit, withBody)))) return false;
    if (setting && card.id) {
      await setCardModel(dir, card.id, setting.model, setting.effort).catch((e) => errorToast("Could not save the model", e));
    }
    return true;
  };

  const proposal = Object.values(triages).find((t) => t.status === "proposal");
  // An open view of a running item follows the run; when the run ends it keeps the last step it saw.
  const followed = dialog?.kind === "view" && dialog.running ? running.find((r) => r.itemId.toLowerCase() === dialog.id?.toLowerCase()) : undefined;
  const shown: DialogTarget | null =
    dialog?.kind === "view" && followed
      ? { ...dialog, running: { phase: followed.phase, attempt: followed.attempt, since: followed.startedAt, detail: followed.detail } }
      : dialog;
  const target: DialogTarget | null =
    shown ?? (proposal?.status === "proposal" ? { kind: "proposal", card: proposal.card, spot: proposal.spot, result: proposal.result } : null);

  const closeDialog = () => {
    if (dialog) setDialog(null);
    else if (proposal?.status === "proposal") clearTriage(proposal.card);
  };

  // ----- suggest models -----

  const startSuggest = async () => {
    if (suggest) return;
    const cards = unsetCards(board, settings, isLive);
    if (!cards.length) {
      toast.add({ title: "Every Open card has a model" });
      return;
    }
    setSuggest({ status: "loading" });
    try {
      const rules = await modelRules(dir).catch(() => []);
      const json = await suggestModels(dir, suggestPrompt(cards, rules));
      const found = parseSuggestions(json, cards.map((c) => c.id!));
      const items = cards.filter((c) => found[c.id!]).map((c) => ({ id: c.id!, title: c.text, ...found[c.id!] }));
      if (!items.length) throw new Error("No suggestions came back");
      setSuggest({ status: "ready", items });
    } catch (e) {
      setSuggest(null);
      errorToast("Could not suggest models", e);
    }
  };

  // ----- delete with undo -----

  const remove = (card: Card) => {
    let before = "";
    let after = "";
    apply((src) => {
      before = src;
      after = deleteCard(src, card);
      return after;
    }).then((ok) => {
      if (!ok) return;
      clearTriage(card);
      setDialog((d) => (d?.kind === "edit" && d.card.key === card.key ? null : d));
      toast.add({
        title: `Deleted ${card.id ?? firstWords(card.text)}`,
        timeout: 8000,
        actionProps: {
          children: "Undo",
          onClick: () => {
            let changed = false;
            apply((cur) => {
              if (cur !== after) {
                changed = true;
                return cur;
              }
              return before;
            }).then(() => changed && errorToast("Could not undo: the file changed"));
          },
        },
      });
    });
  };

  // ----- the card menu -----

  const worktree = (card: Card) => {
    const parts = dir.replace(/\/+$/, "").split("/");
    const name = parts.pop() ?? "";
    return `${parts.join("/")}/.baton/worktrees/${name}/${card.id!.toLowerCase()}`;
  };

  const menuFor = (card: Card, column: BoardColumn, live: boolean) => (api: { edit: () => void; answer: () => void }) => {
    const del: MenuEntry = { label: "Delete", icon: Trash2, destructive: true, separatorBefore: true, onSelect: () => remove(card) };
    const edit: MenuEntry = { label: "Edit", icon: Pencil, onSelect: api.edit };
    const toOpen: MenuEntry = {
      label: "Open",
      icon: Undo2,
      onSelect: () => apply((src) => moveCard(src, card, { column: "open", group: null })),
    };
    if (live) {
      if (!card.id) return [];
      return [
        ...(onStopNow ? [{ label: "Stop now", icon: OctagonX, onSelect: onStopNow } satisfies MenuEntry] : []),
        { label: "Open worktree folder", icon: FolderOpen, onSelect: () => openPath(worktree(card)).catch((e) => errorToast("Could not open the folder", e)) },
      ];
    }
    const triageEntry: MenuEntry = {
      label: "Triage",
      icon: Sparkles,
      onSelect: () => startTriage(card, { group: openGroups[0] ?? null, beforeRaw: null }),
    };
    if (column === "inbox") return [edit, triageEntry, del];
    if (column === "parked") return [edit, toOpen, del];
    if (column === "needs") {
      return [edit, ...(card.id && onAnswer ? [{ label: "Answer", icon: MessageSquareReply, onSelect: api.answer }] : []), del];
    }
    const first = board.cards.find((c) => c.column === "open" && !isLive(c) && c.group === card.group);
    const now = settingFor(settings, card.id);
    const stored = settings[Object.keys(settings).find((k) => k.toLowerCase() === card.id?.toLowerCase()) ?? ""];
    const save = (model: string | null, effort: string | null) =>
      setCardModel(dir, card.id!, model, effort).catch((e) => errorToast("Could not save the model", e));
    const modelEntries: MenuEntry[] = card.id
      ? [
          {
            label: "Model",
            icon: Cpu,
            choices: MODELS.map((m) => ({ label: m.charAt(0).toUpperCase() + m.slice(1), current: now.model === m, onSelect: () => save(m, stored?.effort ?? null) })),
          },
          {
            label: "Effort",
            icon: Gauge,
            choices: EFFORTS.map((e) => ({ label: e, current: now.effort === e, onSelect: () => save(stored?.model ?? null, e) })),
          },
          ...(now.explicit ? [{ label: "Use project default", icon: RotateCcw, onSelect: () => save(null, null) } satisfies MenuEntry] : []),
        ]
      : [];
    return [
      edit,
      ...(card.id
        ? [
            {
              label: "Change type",
              icon: Tag,
              choices: TYPES.map((t) => ({ label: t, current: card.type === t, onSelect: () => apply((src) => setType(src, card, t)) })),
            } satisfies MenuEntry,
          ]
        : [triageEntry]),
      ...modelEntries,
      ...(first && first.line !== card.line
        ? [{ label: "Move to top", icon: ArrowUpToLine, onSelect: () => apply((src) => moveCard(src, card, { column: "open", group: card.group, before: first })) }]
        : []),
      ...(openGroups.length
        ? [
            {
              label: "Move to milestone",
              icon: FolderInput,
              choices: openGroups.map((g) => ({
                label: g,
                current: card.group === g,
                onSelect: () => apply((src) => moveCard(src, card, { column: "open", group: g })),
              })),
            } satisfies MenuEntry,
          ]
        : []),
      { label: "Park", icon: Pause, onSelect: () => apply((src) => moveCard(src, card, { column: "parked" })) },
      { label: "Back to Inbox", icon: Inbox, onSelect: () => apply((src) => moveCard(src, card, { column: "inbox" })) },
      del,
    ];
  };

  const marker = (card: Card, column: BoardColumn, live: boolean) =>
    live
      ? undefined
      : column === "open" && !card.id
        ? { icon: Ban, text: "Won't run: not triaged" }
        : undefined;

  const submitNew = (title: string, body: string) => {
    const text = body.trim() ? `${title.trim()}\n${body.trim()}` : title.trim();
    if (!text) return;
    const { title: t } = splitTitle(text);
    remember({ [`note:${t.trim()}`]: Math.floor(Date.now() / 1000) });
    // T8 replaces this with the Inbox actions; until then the item gets the body it was typed with and a placeholder check.
    const { title: head, body: rest } = splitTitle(text);
    apply((src) => addToInbox(src, changelog, { type: "feat", title: head, body: rest || head, doneWhen: "(to be written)" }));
  };

  // "N" adds an item, from anywhere on the board. By key position, so it works on a Hebrew layout too.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "KeyN" || e.metaKey || e.ctrlKey || e.altKey) return;
      if ((e.target as HTMLElement | null)?.closest("input, textarea, select, [contenteditable]")) return;
      if (document.querySelector("[role=dialog], [role=alertdialog], [role=menu]")) return;
      e.preventDefault();
      setDialog({ kind: "new" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // An Open card's place in the run order: 1 runs next.
  const ready = board.cards.filter((c) => c.column === "open" && c.id && !isLive(c));
  const runOrder = new Map(ready.map((c, i) => [c.key, i + 1]));
  const noModel = unsetCards(board, settings, isLive);

  // After a column was dragged, the way back to equal widths shows in the top bar.
  const toolbar =
    actionsSlot &&
    uneven(widths) &&
    createPortal(
      <Button variant="ghost" className="text-muted-foreground" onClick={equalWidths}>
        <Columns3 />
        Equal widths
      </Button>,
      actionsSlot,
    );

  const newItem = (
    <Tooltip>
      <TooltipTrigger render={<Button variant="ghost" size="icon" aria-label="New item" onClick={() => setDialog({ kind: "new" })} />}>
        <Plus />
      </TooltipTrigger>
      <TooltipContent className="flex items-center gap-2">
        New item
        <Kbd>N</Kbd>
      </TooltipContent>
    </Tooltip>
  );

  // Open items without a model of their own run on the project's: one click asks Claude to pick for each.
  const suggestButton = noModel.length > 0 && (
    <Tooltip>
      <TooltipTrigger render={<Button variant="ghost" size="icon" aria-label="Suggest models" disabled={!!suggest} onClick={startSuggest} />}>
        {suggest?.status === "loading" ? <Spinner className="size-4" /> : <Sparkles />}
      </TooltipTrigger>
      <TooltipContent className="max-w-64">
        Suggest models: {noModel.length === 1 ? "1 item has" : `${noModel.length} items have`} no model of their own and run on the project's. Claude proposes a model and effort for
        each; nothing changes until you accept.
      </TooltipContent>
    </Tooltip>
  );

  const doneColumn = (
    <section
      aria-label="Done"
      data-status="done"
      className={cn(COLUMN, dragKey && "opacity-60")}
      onDragOver={(e) => {
        if (!dragKey) return;
        e.dataTransfer.dropEffect = "none";
        setDrop(null);
      }}
    >
      <ColumnHeader id="done" title="Done" count={finished.total} />
      <div role="list" className={LIST}>
        {done.length === 0 && <Empty />}
        {done.map((d) => (
          <CardView
            key={d.key}
            id={d.id}
            type={d.type}
            title={d.title}
            text={d.text}
            readOnly
            created={d.id ? created[d.id] : undefined}
            rating={onRate ? { value: ratings[d.ratingKey]?.score ?? null, onRate: (score) => onRate(d.ratingKey, { score }) } : undefined}
            onOpen={() => openDone(d)}
          />
        ))}
      </div>
    </section>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col pb-4">
      {toolbar}
      <div className="min-h-0 flex-1 overflow-x-auto px-4 pt-2">
        <ResizablePanelGroup
          groupRef={groupRef}
          orientation="horizontal"
          defaultLayout={initialWidths}
          onLayoutChanged={(l) => {
            setWidths(l);
            localStorage.setItem(WIDTHS_KEY, JSON.stringify(l));
          }}
          className="min-w-228"
        >
          {ORDER.map((id, i) => (
            <Fragment key={id}>
              {i > 0 && (
                <ResizableHandle
                  title="Drag to resize. Double-click for equal widths."
                  onDoubleClick={equalWidths}
                  className="w-2 bg-transparent after:w-0.5 after:rounded-full after:transition-colors after:duration-(--duration-fast) hover:after:bg-border focus-visible:bg-transparent focus-visible:after:bg-ring data-[separator=active]:after:bg-ring"
                />
              )}
              <ResizablePanel id={id} minSize="176px">
                {id === "done" ? doneColumn : renderColumn(id, columnTitle(id))}
              </ResizablePanel>
            </Fragment>
          ))}
        </ResizablePanelGroup>
      </div>
      <CardDialog
        target={target}
        board={board}
        backlog={backlog}
        changelog={changelog}
        settings={settings}
        created={created}
        updated={updated}
        order={Object.fromEntries(runOrder)}
        columnTitle={columnTitle}
        onClose={closeDialog}
        onSave={saveEdit}
        onAnswer={onAnswer}
        ratings={ratings}
        onRate={onRate}
        onDelete={remove}
        onTriage={async (card, edit) => {
          let target = card;
          if (edit) {
            const fresh = parseBacklog(saveCard(backlog, card, edit)).cards.find((c) => c.line === card.line);
            if (!fresh) throw new Error("stale card");
            if (!(await saveEdit(card, edit, true, null))) throw new Error("not saved");
            target = fresh;
          }
          startTriage(target, { group: openGroups[0] ?? null, beforeRaw: null });
        }}
        onAccept={acceptTriage}
        onAdd={submitNew}
      />
      <SuggestDialog
        items={suggest?.status === "ready" ? suggest.items : null}
        onClose={() => setSuggest(null)}
        onApply={(changes) => {
          setSuggest(null);
          setCardModels(dir, changes).catch((e) => errorToast("Could not save the models", e));
        }}
      />
    </div>
  );

  function renderColumn(column: BoardColumn, title: string) {
    const ls = lanes(column);
    const count = ls.reduce((n, l) => n + l.cards.length, 0);
    const isTarget = drop?.column === column;
    const refuses = !!dragKey && !accepts(column);
    return (
      <section
        aria-label={title}
        data-status={column}
        className={cn(COLUMN, refuses && "opacity-60", isTarget && "ring-2 ring-status/40 ring-inset")}
        onDragOver={(e) => {
          if (!dragKey || !allow(e, column)) return;
          e.preventDefault();
          setDropIfChanged({ column, group: lastGroup(column), beforeKey: null });
        }}
        onDrop={(e) => {
          e.preventDefault();
          if (accepts(column)) commitDrop();
          else {
            setDragKey(null);
            setDrop(null);
          }
        }}
      >
        <ColumnHeader id={column} title={title} count={count} live={column === "wip" && running.length > 0}>
          {column === "inbox" && newItem}
          {column === "open" && suggestButton}
        </ColumnHeader>
        <div role="list" className={LIST}>
          {count === 0 && !(isTarget && drop) && <Empty />}
          {ls.map((lane) => {
            const laneEnd = isTarget && drop?.beforeKey === null && drop.group === lane.group;
            return (
              <div
                key={lane.group ?? "_"}
                className="flex flex-col gap-2"
                onDragOver={(e) => {
                  if (!dragKey || !lane.group || !allow(e, column)) return;
                  e.preventDefault();
                  e.stopPropagation();
                  setDropIfChanged({ column, group: lane.group, beforeKey: null });
                }}
              >
                {lane.group && (
                  <h3 dir="auto" title={lane.group} className="truncate px-1 text-xs font-medium text-foreground/70">{lane.group}</h3>
                )}
                {lane.cards.map((card, i) => {
                  const run = runOf(card);
                  const live = !!run;
                  const tri = column === "inbox" ? triages[card.raw] : undefined;
                  const key = cardKey(card);
                  const questions = card.extra.filter((l) => QUESTION.test(l));
                  return (
                    <div key={card.key} className="flex flex-col gap-2">
                      {isTarget && drop?.beforeKey === card.key && <Indicator />}
                      <CardView
                        id={card.id}
                        type={card.type}
                        text={card.text}
                        body={card.body}
                        notes={column === "needs" ? (questions.length ? questions : card.extra) : undefined}
                        run={run}
                        order={runOrder.get(card.key)}
                        model={card.id ? (({ model, effort, explicit }) => ({ label: settingLabel(model, effort), explicit }))(settingFor(settings, card.id)) : undefined}
                        created={created[key]}
                        updated={updated[key]}
                        busy={!!tri}
                        marker={marker(card, column, live)}
                        menu={menuFor(card, column, live)}
                        onDelete={live ? undefined : () => remove(card)}
                        dragging={dragKey === card.key}
                        onOpen={(focusAnswer) => openCard(card, column, live, focusAnswer)}
                        onAnswer={column === "needs" ? () => openCard(card, column, false, true) : undefined}
                        onDragStart={(e) => {
                          e.dataTransfer.effectAllowed = "move";
                          e.dataTransfer.setData("text/plain", card.raw);
                          setDragKey(card.key);
                        }}
                        onDragEnd={() => {
                          setDragKey(null);
                          setDrop(null);
                        }}
                        onDragOver={(e) => overCard(e, column, lane, i)}
                      >
                        {tri?.status === "loading" && (
                          <p className="flex items-center gap-2 text-xs text-muted-foreground">
                            <Spinner className="size-4" />
                            Triaging
                          </p>
                        )}
                      </CardView>
                    </div>
                  );
                })}
                {laneEnd && <Indicator />}
              </div>
            );
          })}
        </div>
      </section>
    );
  }
}
