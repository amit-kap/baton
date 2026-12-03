import { useMemo, useState } from "react";
import { Plus, Send } from "lucide-react";
import { Button } from "@amit-kap/glaze/components/button";
import { Textarea } from "@amit-kap/glaze/components/textarea";
import { cn } from "@amit-kap/glaze/lib/utils";
import {
  COLUMNS,
  addToInbox,
  editCard,
  moveCard,
  parseBacklog,
  parseChangelog,
  type Card,
  type ColumnId,
} from "../lib/backlog";
import { CardView } from "./CardView";

interface Props {
  backlog: string;
  changelog: string | null;
  apply: (edit: (src: string) => string) => void;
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

interface Lane {
  group: string | null;
  cards: Card[];
}

function ColumnHeader({ title, count, children }: { title: string; count: number; children?: React.ReactNode }) {
  return (
    <div className="flex h-8 shrink-0 items-center gap-2 px-1">
      <h2 className="text-sm font-medium">{title}</h2>
      <span className="text-sm text-muted-foreground tabular-nums">{count}</span>
      <div className="ml-auto">{children}</div>
    </div>
  );
}

const Indicator = () => <div className="h-0.5 shrink-0 rounded-full bg-primary" />;

export function Board({ backlog, changelog, apply, liveId = null, onAnswer }: Props) {
  const board = useMemo(() => parseBacklog(backlog), [backlog]);
  const done = useMemo(() => (changelog ? parseChangelog(changelog, 20) : []), [changelog]);
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [drop, setDrop] = useState<Drop | null>(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");

  const isLive = (c: Card) => !!liveId && c.column === "open" && c.id?.toLowerCase() === liveId.toLowerCase();
  const lanes = (column: ColumnId): Lane[] => {
    const cards =
      column === "wip"
        ? [...board.cards.filter(isLive).map((c) => ({ ...c, group: null })), ...board.cards.filter((c) => c.column === "wip")]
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

  const overCard = (e: React.DragEvent, column: ColumnId, lane: Lane, i: number) => {
    if (!dragKey) return;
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
    if (!card || !target) return;
    const before = board.cards.find((c) => c.key === target.beforeKey) ?? null;
    apply((src) => moveCard(src, card, { column: target.column, group: target.group, before }));
  };

  const submitNew = () => {
    const text = draft.trim();
    if (text) apply((src) => addToInbox(src, text));
    setDraft("");
  };

  const doneColumn = (
    <section key="done" aria-label="Done" className="flex min-w-44 flex-1 basis-0 flex-col gap-2">
      <ColumnHeader title="Done" count={done.length} />
      <div role="list" className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-1">
        {done.map((d) => (
          <CardView key={d.key} id={d.id} type={d.type} text={d.text} readOnly />
        ))}
      </div>
    </section>
  );

  return (
    <div className="flex min-h-0 flex-1 gap-4 overflow-x-auto px-4 pb-4">
      {COLUMNS.map(({ id: column, title }) => [column === "needs" && doneColumn, renderColumn(column, title)])}
    </div>
  );

  function renderColumn(column: ColumnId, title: string) {
    const ls = lanes(column);
    const count = ls.reduce((n, l) => n + l.cards.length, 0);
    const isTarget = drop?.column === column;
    return (
      <section
        key={column}
        aria-label={title}
        className="flex min-w-44 flex-1 basis-0 flex-col gap-2"
        onDragOver={(e) => {
          if (!dragKey) return;
          e.preventDefault();
          setDropIfChanged({ column, group: lastGroup(column), beforeKey: null });
        }}
        onDrop={(e) => {
          e.preventDefault();
          commitDrop();
        }}
      >
        <ColumnHeader title={title} count={count}>
          {column === "inbox" && (
            <Button variant="ghost" size="icon-sm" aria-label="Add to Inbox" onClick={() => setAdding(true)}>
              <Plus />
            </Button>
          )}
        </ColumnHeader>
        <div
          role="list"
          className={cn(
            "flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto rounded-xl p-1",
            dragKey && "bg-[var(--sunken)]",
            isTarget && "outline outline-1 outline-border",
          )}
        >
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
              className="min-h-20 shrink-0 text-sm"
            />
          )}
          {ls.map((lane) => {
            const laneEnd = isTarget && drop?.beforeKey === null && drop.group === lane.group;
            return (
              <div
                key={lane.group ?? "_"}
                className="flex flex-col gap-2"
                onDragOver={(e) => {
                  if (!dragKey || !lane.group) return;
                  e.preventDefault();
                  e.stopPropagation();
                  setDropIfChanged({ column, group: lane.group, beforeKey: null });
                }}
              >
                {lane.group && (
                  <h3 className="px-1 pt-2 text-xs font-medium text-muted-foreground">{lane.group}</h3>
                )}
                {lane.cards.map((card, i) => (
                  <div key={card.key} className="flex flex-col gap-2">
                    {isTarget && drop?.beforeKey === card.key && <Indicator />}
                    <CardView
                      id={card.id}
                      type={card.type}
                      text={card.text}
                      checked={card.checked}
                      notes={card.extra}
                      live={isLive(card) || (column === "wip" && card.column === "open")}
                      dragging={dragKey === card.key}
                      onEdit={(text) => apply((src) => editCard(src, card, text))}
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
                    </CardView>
                  </div>
                ))}
                {laneEnd && <Indicator />}
              </div>
            );
          })}
        </div>
      </section>
    );
  }
}
