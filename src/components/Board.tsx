import { useEffect, useMemo, useState } from "react";
import {
  ArrowUpToLine,
  Ban,
  Circle,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleDot,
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
import { Spinner } from "@amit-kap/glaze/components/spinner";
import { toast } from "@amit-kap/glaze/components/toast";
import { cn } from "@amit-kap/glaze/lib/utils";
import {
  COLUMNS,
  EFFORTS,
  MODELS,
  TYPES,
  addToInbox,
  deleteCard,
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
  type Card,
  type CardEdit,
  type ColumnId,
  type DoneEntry,
  type Triaged,
  type TriageResult,
  cardKey,
  formatCreated,
  splitTitle,
} from "../lib/backlog";
import { PHASE_LABEL } from "./RunControls";
import { openPath, type Current, setCardModel, setCardModels, suggestModels, triage } from "../lib/api";
import { useCardModels } from "../lib/useCardModels";
import { useCardCreated } from "../lib/useCardCreated";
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
  /** The item the runner is working on: shown in WIP, fixed in place. */
  liveId?: string | null;
  /** The live item's step, what the agent is doing, and when it started. */
  liveRun?: Current | null;
  onAnswer?: (id: string, answer: string) => Promise<void>;
}

interface Drop {
  column: ColumnId;
  group: string | null;
  beforeKey: string | null;
}

type Triage = { status: "loading"; spot: Spot } | { status: "proposal"; card: Card; spot: Spot; result: TriageResult };

/** Which drops are allowed: Inbox and Open trade cards, Open and Needs input trade cards, WIP and Done take none. */
const MOVES: Record<ColumnId, ColumnId[]> = {
  inbox: ["inbox", "open"],
  open: ["inbox", "open", "needs"],
  needs: ["open", "needs"],
  wip: ["open"],
};

const firstWords = (s: string) => {
  const t = s.replace(/\*\*|`/g, "").trim();
  return t.length > 32 ? t.slice(0, 32).trimEnd() + "..." : t;
};

interface Lane {
  group: string | null;
  cards: Card[];
}

type HeaderId = ColumnId | "done";

const STATUS: Record<HeaderId, { icon: LucideIcon; tint: string }> = {
  inbox: { icon: CircleDashed, tint: "text-muted-foreground" },
  open: { icon: Circle, tint: "text-muted-foreground" },
  wip: { icon: CircleDot, tint: "text-primary" },
  done: { icon: CircleCheck, tint: "text-muted-foreground" },
  needs: { icon: CircleAlert, tint: "text-severity-medium" },
};

const COLUMN = "flex min-w-44 flex-1 basis-0 flex-col rounded-lg bg-muted/40";
// Lanes (groups) sit 16 px apart, cards inside a lane 8 px apart.
const LIST = "flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-2 pt-0 [scrollbar-width:thin]";

function ColumnHeader({ id, title, count, show, children }: { id: HeaderId; title: string; count: number; show?: boolean; children?: React.ReactNode }) {
  const { icon: Icon, tint } = STATUS[id];
  return (
    <div className="group/header flex h-10 shrink-0 items-center gap-2 pl-3 pr-2">
      <Icon size={16} aria-hidden className={cn("shrink-0", tint)} />
      <h2 className="text-sm font-medium">{title}</h2>
      <span className="text-sm text-muted-foreground tabular-nums">{count}</span>
      {children && (
        <div data-reveal className={cn("ml-auto opacity-0 transition-opacity duration-(--duration-fast)group-hover/header:opacity-100 focus-within:opacity-100", show && "opacity-100")}>
          {children}
        </div>
      )}
    </div>
  );
}

function Empty({ hint }: { hint?: string }) {
  return (
    <div className="flex flex-col items-center gap-1 px-2 py-6 text-center">
      <p className="text-sm text-muted-foreground">No items found</p>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

const Indicator = () => <div className="shrink-0 rounded-full border-t-2 border-primary" />;

export function Board({ backlog, changelog, apply, dir, onStopNow, liveId = null, liveRun = null, onAnswer }: Props) {
  const board = useMemo(() => parseBacklog(backlog), [backlog]);
  const done = useMemo(() => (changelog ? parseChangelog(changelog, 20) : []), [changelog]);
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
  const createdText = (key: string | null) => (key && created[key] ? formatCreated(created[key]) : undefined);
  const [dialog, setDialog] = useState<DialogTarget | null>(null);
  const [suggest, setSuggest] = useState<{ status: "loading" } | { status: "ready"; items: Suggestions } | null>(null);

  const isLive = (c: Card) =>
    !!liveId && (c.column === "open" || c.column === "wip") && c.id?.toLowerCase() === liveId.toLowerCase();
  const lanes = (column: ColumnId): Lane[] => {
    const cards =
      column === "wip"
        ? [
            ...board.cards.filter((c) => c.column === "open" && isLive(c)).map((c) => ({ ...c, group: null })),
            ...board.cards.filter((c) => c.column === "wip"),
          ]
        : board.cards.filter((c) => c.column === column && !isLive(c));
    const section = board.sections.find((s) => s.column === column);
    const ungrouped = cards.filter((c) => c.group === null);
    const out: Lane[] = ungrouped.length || !section?.groups.length ? [{ group: null, cards: ungrouped }] : [];
    for (const g of section?.groups ?? []) out.push({ group: g.title, cards: cards.filter((c) => c.group === g.title) });
    return out;
  };

  const lastGroup = (column: ColumnId) => {
    const s = board.sections.find((x) => x.column === column);
    return s?.groups.length ? s.groups[s.groups.length - 1].title : null;
  };

  const setDropIfChanged = (d: Drop) =>
    setDrop((cur) => (cur && cur.column === d.column && cur.group === d.group && cur.beforeKey === d.beforeKey ? cur : d));

  const dragged = board.cards.find((c) => c.key === dragKey) ?? null;
  const accepts = (column: ColumnId) => !dragged || MOVES[dragged.column].includes(column);

  /** Whether this column takes the drag; if not, the cursor says so and no indicator shows. */
  const allow = (e: React.DragEvent, column: ColumnId) => {
    if (accepts(column)) return true;
    e.dataTransfer.dropEffect = "none";
    setDrop(null);
    return false;
  };

  const overCard = (e: React.DragEvent, column: ColumnId, lane: Lane, i: number) => {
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
    apply((src) => moveCard(src, card, { column: target.column, group: target.group, before }));
  };

  // ----- triage -----

  const openGroups = board.sections.find((s) => s.column === "open")?.groups.map((g) => g.title) ?? [];

  const startTriage = async (card: Card, spot: Spot) => {
    if (triages[card.raw]) return;
    setTriages((t) => ({ ...t, [card.raw]: { status: "loading", spot } }));
    try {
      const json = await triage(dir, triagePrompt(board, changelog, card.body ? `${card.text}\n${card.body}` : card.text));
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

  const columnTitle = (c: ColumnId) => COLUMNS.find((x) => x.id === c)!.title;

  const openCard = (card: Card, column: ColumnId, live: boolean, focusAnswer = false) => {
    if (live) {
      const { model, effort } = settingFor(settings, card.id);
      setDialog({ kind: "view", id: card.id, type: card.type, column: "In progress", title: card.text, body: card.body, notes: [], setting: { model, effort }, created: created[cardKey(card)] });
    } else {
      setDialog({ kind: "edit", card, column, focusAnswer });
    }
  };

  const openDone = (d: DoneEntry) =>
    setDialog({ kind: "view", id: d.id, type: d.type, column: "Done", title: d.title ?? d.text, body: d.title ? d.text : "", notes: [], created: d.id ? created[d.id] : undefined });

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
  const target: DialogTarget | null =
    dialog ?? (proposal?.status === "proposal" ? { kind: "proposal", card: proposal.card, spot: proposal.spot, result: proposal.result } : null);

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
      const json = await suggestModels(dir, suggestPrompt(cards));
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

  const menuFor = (card: Card, column: ColumnId, live: boolean) => (api: { edit: () => void; answer: () => void }) => {
    const del: MenuEntry = { label: "Delete", icon: Trash2, destructive: true, separatorBefore: true, onSelect: () => remove(card) };
    const edit: MenuEntry = { label: "Edit", icon: Pencil, onSelect: api.edit };
    const toOpen: MenuEntry = {
      label: "Back to Open",
      icon: Undo2,
      onSelect: () => apply((src) => moveCard(src, card, { column: "open", group: lastGroup("open") })),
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
    if (column === "wip") return [toOpen, del];
    if (column === "needs") {
      return [edit, ...(card.id && onAnswer ? [{ label: "Answer", icon: MessageSquareReply, onSelect: api.answer }] : []), toOpen, del];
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
              label: "Move to group",
              icon: FolderInput,
              choices: openGroups.map((g) => ({
                label: g,
                current: card.group === g,
                onSelect: () => apply((src) => moveCard(src, card, { column: "open", group: g })),
              })),
            } satisfies MenuEntry,
          ]
        : []),
      { label: "Back to Inbox", icon: Inbox, onSelect: () => apply((src) => moveCard(src, card, { column: "inbox" })) },
      del,
    ];
  };

  const marker = (card: Card, column: ColumnId, live: boolean) =>
    live
      ? undefined
      : column === "open" && !card.id
        ? { icon: Ban, text: "Won't run: not triaged" }
        : column === "wip"
          ? { icon: Pause, text: "Not running" }
          : undefined;

  const submitNew = (title: string, body: string) => {
    const text = body.trim() ? `${title.trim()}\n${body.trim()}` : title.trim();
    if (!text) return;
    const { title: t } = splitTitle(text);
    remember({ [`note:${t.trim()}`]: Math.floor(Date.now() / 1000) });
    apply((src) => addToInbox(src, text));
  };

  const doneColumn = (
    <section
      key="done"
      aria-label="Done"
      className={cn(COLUMN, dragKey && "opacity-60")}
      onDragOver={(e) => {
        if (!dragKey) return;
        e.dataTransfer.dropEffect = "none";
        setDrop(null);
      }}
    >
      <ColumnHeader id="done" title="Done" count={done.length} />
      <div role="list" className={LIST}>
        {done.length === 0 && <Empty />}
        {done.map((d) => (
          <CardView key={d.key} id={d.id} type={d.type} title={d.title} text={d.text} readOnly created={createdText(d.id)} onOpen={() => openDone(d)} />
        ))}
      </div>
    </section>
  );

  return (
    <div className="flex min-h-0 flex-1 gap-2 overflow-x-auto px-4 pb-4">
      {COLUMNS.map(({ id: column, title }) => [column === "needs" && doneColumn, renderColumn(column, title)])}
      <CardDialog
        target={target}
        board={board}
        backlog={backlog}
        changelog={changelog}
        settings={settings}
        created={created}
        columnTitle={columnTitle}
        onClose={closeDialog}
        onSave={saveEdit}
        onAnswer={onAnswer}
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

  function renderColumn(column: ColumnId, title: string) {
    const ls = lanes(column);
    const count = ls.reduce((n, l) => n + l.cards.length, 0);
    const isTarget = drop?.column === column;
    const refuses = !!dragKey && !accepts(column);
    return (
      <section
        key={column}
        aria-label={title}
        className={cn(COLUMN, dragKey && !refuses && "bg-muted/60", refuses && "opacity-60", isTarget && "bg-muted")}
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
        <ColumnHeader id={column} title={title} count={count} show={column === "inbox" || (column === "open" && !!suggest)}>
          {column === "inbox" && (
            <Button variant="ghost" size="icon-sm" aria-label="Add to Inbox" onClick={() => setDialog({ kind: "new" })}>
              <Plus />
            </Button>
          )}
          {column === "open" && (
            <Button variant="ghost" size="icon-sm" aria-label="Suggest models" disabled={!!suggest} onClick={startSuggest}>
              {suggest?.status === "loading" ? <Spinner className="size-4" /> : <Sparkles />}
            </Button>
          )}
        </ColumnHeader>
        <div role="list" className={LIST}>
          {count === 0 && !(isTarget && drop) && (
            <Empty hint={column === "inbox" ? "click '+' to add an item" : undefined} />
          )}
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
                  <h3 dir="auto" title={lane.group} className="truncate px-1 text-xs font-medium text-muted-foreground">{lane.group}</h3>
                )}
                {lane.cards.map((card, i) => {
                  const live = isLive(card);
                  const tri = column === "inbox" ? triages[card.raw] : undefined;
                  return (
                    <div key={card.key} className="flex flex-col gap-2">
                      {isTarget && drop?.beforeKey === card.key && <Indicator />}
                      <CardView
                        id={card.id}
                        type={card.type}
                        text={card.text}
                        body={card.body}
                        checked={card.checked}
                        notes={column === "needs" ? card.extra : undefined}
                        live={live}
                        model={card.id ? (({ model, effort, explicit }) => ({ label: settingLabel(model, effort), explicit }))(settingFor(settings, card.id)) : undefined}
                        created={createdText(cardKey(card))}
                        activity={
                          live && liveRun
                            ? { text: liveRun.phase === "agent" && liveRun.detail ? liveRun.detail : PHASE_LABEL[liveRun.phase] ?? liveRun.phase, since: liveRun.startedAt }
                            : undefined
                        }
                        busy={!!tri}
                        marker={marker(card, column, live)}
                        menu={menuFor(card, column, live)}
                        onDelete={live ? undefined : () => remove(card)}
                        dragging={dragKey === card.key}
                        onOpen={(focusAnswer) => openCard(card, column, live, focusAnswer)}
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
