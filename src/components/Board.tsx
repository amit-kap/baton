import { useMemo, useState } from "react";
import {
  ArrowUpToLine,
  Ban,
  Circle,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleDot,
  FolderInput,
  FolderOpen,
  Inbox,
  MessageSquareReply,
  OctagonX,
  Pause,
  Pencil,
  Plus,
  Send,
  Sparkles,
  Tag,
  Trash2,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@amit-kap/glaze/components/button";
import { Spinner } from "@amit-kap/glaze/components/spinner";
import { Textarea } from "@amit-kap/glaze/components/textarea";
import { toast } from "@amit-kap/glaze/components/toast";
import { cn } from "@amit-kap/glaze/lib/utils";
import {
  COLUMNS,
  TYPES,
  addToInbox,
  deleteCard,
  editCard,
  moveCard,
  parseBacklog,
  parseChangelog,
  parseTriage,
  setType,
  triageCard,
  triagePrompt,
  type Card,
  type ColumnId,
  type Triaged,
  type TriageResult,
} from "../lib/backlog";
import { openPath, triage } from "../lib/api";
import { CardView } from "./CardView";
import type { MenuEntry } from "./CardMenu";
import { TriageProposal } from "./TriageProposal";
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
  onAnswer?: (id: string, answer: string) => Promise<void>;
}

function AnswerBox({ onSend }: { onSend: (answer: string) => Promise<void> }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      await onSend(text.trim());
      setText("");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-2" onDoubleClick={(e) => e.stopPropagation()}>
      <Textarea
        value={text}
        aria-label="Answer"
        placeholder="Answer"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            send();
          }
        }}
        className="min-h-16 text-sm"
      />
      <Button size="sm" className="self-end" disabled={!text.trim() || busy} onClick={send}>
        <Send />
        Send
      </Button>
    </div>
  );
}

interface Drop {
  column: ColumnId;
  group: string | null;
  beforeKey: string | null;
}

/** Where a triaged card lands unless Amit picks another group. */
interface Spot {
  group: string | null;
  beforeRaw: string | null;
}

type Triage = { status: "loading"; spot: Spot } | { status: "proposal"; spot: Spot; result: TriageResult };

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
  wip: { icon: CircleDot, tint: "text-severity-medium" },
  done: { icon: CircleCheck, tint: "text-primary/70" },
  needs: { icon: CircleAlert, tint: "text-destructive" },
};

const COLUMN = "flex min-w-44 flex-1 basis-0 flex-col rounded-lg bg-muted/40 transition-colors";
const LIST = "flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2 pt-0 [scrollbar-width:thin]";

function ColumnHeader({ id, title, count, children }: { id: HeaderId; title: string; count: number; children?: React.ReactNode }) {
  const { icon: Icon, tint } = STATUS[id];
  return (
    <div className="group/header flex h-10 shrink-0 items-center gap-2 pl-3 pr-2">
      <Icon size={14} aria-hidden className={cn("shrink-0", tint)} />
      <h2 className="text-sm font-medium">{title}</h2>
      <span className="text-sm text-muted-foreground tabular-nums">{count}</span>
      {children && (
        <div className="ml-auto opacity-0 transition-opacity group-hover/header:opacity-100 focus-within:opacity-100">
          {children}
        </div>
      )}
    </div>
  );
}

const Indicator = () => <div className="shrink-0 rounded-full border-t-2 border-primary" />;

export function Board({ backlog, changelog, apply, dir, onStopNow, liveId = null, onAnswer }: Props) {
  const board = useMemo(() => parseBacklog(backlog), [backlog]);
  const done = useMemo(() => (changelog ? parseChangelog(changelog, 20) : []), [changelog]);
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [drop, setDrop] = useState<Drop | null>(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const [triages, setTriages] = useState<Record<string, Triage>>({});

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
      setTriages((t) => ({ ...t, [card.raw]: { status: "proposal", spot, result } }));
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

  const acceptTriage = (card: Card, spot: Spot, t: Triaged) => {
    apply((src) => {
      const b = parseBacklog(src);
      const fresh = b.cards.find((c) => c.column === "inbox" && c.raw === card.raw);
      if (!fresh) throw new Error("stale card");
      const before = spot.beforeRaw ? b.cards.find((c) => c.column === "open" && c.raw === spot.beforeRaw) ?? null : null;
      return triageCard(src, fresh, t, before);
    }).then((ok) => ok && clearTriage(card));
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

  const submitNew = () => {
    const text = draft.trim();
    if (text) apply((src) => addToInbox(src, text));
    setDraft("");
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
        {done.map((d) => (
          <CardView key={d.key} id={d.id} type={d.type} title={d.title} text={d.text} readOnly />
        ))}
      </div>
    </section>
  );

  return (
    <div className="flex min-h-0 flex-1 gap-2 overflow-x-auto px-4 pb-4">
      {COLUMNS.map(({ id: column, title }) => [column === "needs" && doneColumn, renderColumn(column, title)])}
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
        <ColumnHeader id={column} title={title} count={count}>
          {column === "inbox" && (
            <Button variant="ghost" size="icon-sm" aria-label="Add to Inbox" onClick={() => setAdding(true)}>
              <Plus />
            </Button>
          )}
        </ColumnHeader>
        <div role="list" className={LIST}>
          {column === "inbox" && adding && (
            <Textarea
              autoFocus
              value={draft}
              aria-label="New Inbox card"
              onChange={(e) => setDraft(e.target.value)}
              onBlur={() => {
                submitNew();
                setAdding(false);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  submitNew();
                } else if (e.key === "Escape") {
                  setDraft("");
                  setAdding(false);
                }
              }}
              className="min-h-20 shrink-0 bg-card text-sm"
            />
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
                  <h3 className="truncate px-1 pt-2 text-xs font-medium text-muted-foreground">{lane.group}</h3>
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
                        busy={!!tri}
                        marker={marker(card, column, live)}
                        menu={menuFor(card, column, live)}
                        onDelete={live ? undefined : () => remove(card)}
                        dragging={dragKey === card.key}
                        onEdit={(title, body) => apply((src) => editCard(src, card, title, body))}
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
                        {column === "needs" && card.id && onAnswer && <AnswerBox onSend={(a) => onAnswer(card.id!, a)} />}
                        {tri?.status === "loading" && (
                          <p className="flex items-center gap-2 text-xs text-muted-foreground">
                            <Spinner className="size-4" />
                            Triaging
                          </p>
                        )}
                        {tri?.status === "proposal" && (
                          <TriageProposal
                            board={board}
                            backlog={backlog}
                            changelog={changelog}
                            result={tri.result}
                            onAccept={(t) => acceptTriage(card, tri.spot, t)}
                            onCancel={() => clearTriage(card)}
                            onDelete={() => remove(card)}
                          />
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
