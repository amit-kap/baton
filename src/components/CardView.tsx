import { useEffect, useRef, useState } from "react";
import { MessageSquareReply, type LucideIcon } from "lucide-react";
import { Button } from "@amit-kap/glaze/components/button";
import { cn } from "@amit-kap/glaze/lib/utils";
import type { Current } from "../lib/api";
import { formatCreated } from "../lib/backlog";
import { ago, agoLong, elapsed } from "../lib/time";
import { CardMenuButton, type MenuEntry } from "./CardMenu";
import { PHASE_LABEL } from "./RunStatus";
import { LiveGlyph } from "./ui/LiveGlyph";
import { RatingScale } from "./ui/RatingScale";
import { TypeIcon } from "./ui/TypeIcon";

interface Props {
  id: string | null;
  type: string | null;
  /** A heading shown above the text (changelog entries without an ID). */
  title?: string | null;
  /** The card's title, shown on the card. */
  text: string;
  /** Shown as a tooltip on the title. */
  body?: string;
  checked?: boolean | null;
  /** Lines shown on the card under the title (questions waiting for an answer). */
  notes?: string[];
  readOnly?: boolean;
  /** Its place in the run order: 1 runs next. */
  order?: number;
  /** Being worked on now: the step, what the agent is doing, since when. Not draggable. */
  run?: Current | null;
  children?: React.ReactNode;
  dragging?: boolean;
  /** Busy with something else (triage): not draggable, openable or deletable. */
  busy?: boolean;
  /** "Sonnet · medium", and whether it was set on this item or comes from the project. */
  model?: { label: string; explicit: boolean };
  /** Unix seconds. */
  created?: number;
  updated?: number;
  /** One muted line under the text. */
  marker?: { icon: LucideIcon; text: string };
  /** Done cards: the rating shown on the card. Keys 1 to 5 set it on the focused card, 0 clears it. */
  rating?: { value: number | null; onRate: (score: number | null) => void };
  /** The menu's entries; `edit` and `answer` open the card's dialog. */
  menu?: (api: { edit: () => void; answer: () => void }) => MenuEntry[];
  /** Delete or Backspace on the focused card. */
  onDelete?: () => void;
  /** Double-click, Enter or the menu: open the card's dialog. */
  onOpen?: (focusAnswer?: boolean) => void;
  /** Shows an Answer button under the question. */
  onAnswer?: () => void;
  onDragStart?: (e: React.DragEvent) => void;
  onDragEnd?: () => void;
  onDragOver?: (e: React.DragEvent) => void;
}

/** Strip Markdown emphasis and code ticks for display only; the file keeps them. */
const plain = (s: string) => s.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1");

/** The runner's steps, folded into the five a person follows. */
export const STAGES: { label: string; phases: string[] }[] = [
  { label: "Prepare", phases: ["start", "sync", "worktree", "install"] },
  { label: "Agent", phases: ["agent"] },
  { label: "Rebase", phases: ["commit", "rebase", "bookkeeping"] },
  { label: "Verify", phases: ["verify"] },
  { label: "Merge", phases: ["publish", "push"] },
];

export const stageOf = (phase: string) => Math.max(0, STAGES.findIndex((s) => s.phases.includes(phase)));

/** Five segments: done, running now, still to come. */
export function Stepper({ phase, className }: { phase: string; className?: string }) {
  const at = stageOf(phase);
  return (
    <ol aria-label={`Step ${at + 1} of ${STAGES.length}: ${STAGES[at].label}`} className={cn("flex gap-1", className)}>
      {STAGES.map((s, i) => (
        <li
          key={s.label}
          title={s.label}
          className={cn("h-1 flex-1 rounded-full", i < at ? "bg-status" : i === at ? "live-stripe" : "bg-status/15")}
        />
      ))}
    </ol>
  );
}

export function CardView({
  id,
  type,
  title,
  text,
  body = "",
  checked,
  notes = [],
  readOnly,
  order,
  run,
  dragging,
  busy,
  model,
  created,
  updated,
  marker,
  rating,
  menu,
  onDelete,
  onOpen,
  onAnswer,
  onDragStart,
  onDragEnd,
  onDragOver,
  children,
}: Props) {
  const [menuOpen, setMenuOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const live = !!run;

  // Busy cards (triage running) do not open; live and Done cards open to read.
  const fixed = readOnly || live || busy;
  const open = () => {
    if (!busy) onOpen?.();
  };

  const entries = menu && !readOnly && !busy ? menu({ edit: () => onOpen?.(), answer: () => onOpen?.(true) }) : [];
  const stamp = updated ?? created;
  const stampTitle = [created && `Created ${formatCreated(created)}`, updated && `Updated ${agoLong(updated)}`].filter(Boolean).join(" · ");
  const hasHead = !!(id || type || order || run);

  return (
    <div
      ref={root}
      role="listitem"
      tabIndex={busy ? -1 : 0}
      draggable={!fixed}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={onDragOver}
      onDoubleClick={open}
      onContextMenu={(e) => {
        // Right-click opens the same menu as the button. Base UI's ContextMenu
        // trigger swallowed mouse presses in WebKit (no drag, no button click).
        if (!entries.length) return;
        e.preventDefault();
        setMenuOpen(true);
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter") {
          e.preventDefault();
          open();
        } else if (rating && /^[0-5]$/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) {
          e.preventDefault();
          rating.onRate(e.key === "0" ? null : Number(e.key));
        } else if ((e.key === "Delete" || e.key === "Backspace") && onDelete && !fixed) {
          e.preventDefault();
          onDelete();
        }
      }}
      className={cn(
        "group/card relative flex shrink-0 flex-col gap-2 rounded-md bg-card p-3 text-sm shadow-xs outline-none transition-shadow duration-(--duration-fast)",
        "focus-visible:ring-2 focus-visible:ring-ring",
        !fixed && "cursor-grab hover:shadow-sm active:cursor-grabbing",
        readOnly && "bg-card/50 shadow-none",
        live && "live-ring",
        dragging && "opacity-40",
      )}
    >
      {run && (
        <div className={cn("flex items-center gap-2 text-xs", entries.length > 0 && "pr-6")}>
          <LiveGlyph className="text-status" />
          <span className="live-text min-w-0 truncate font-medium">{PHASE_LABEL[run.phase] ?? run.phase}</span>
        </div>
      )}
      {hasHead && (
        <div className={cn("flex h-4 items-center gap-2 text-xs text-muted-foreground", entries.length > 0 && !live && "pr-6")}>
          {order !== undefined && (
            <span title={order === 1 ? "Runs next" : `Number ${order} in the run order`} className="grid h-4 min-w-4 shrink-0 place-items-center rounded-sm bg-status/15 px-1 font-medium text-status tabular-nums">
              {order}
            </span>
          )}
          {type && <TypeIcon type={type} size={12} />}
          {id && <span className="shrink-0 font-mono">{id}</span>}
          {run && run.attempt > 1 && <span className="min-w-0 truncate">attempt {run.attempt}</span>}
          {run && <Elapsed since={run.startedAt} />}
        </div>
      )}
      {title && <p dir="auto" className={cn("line-clamp-3 font-medium break-words", readOnly && "text-muted-foreground")}>{plain(title)}</p>}
      <p
        dir="auto"
        title={body ? plain(body) : undefined}
        className={cn("line-clamp-4 break-words text-pretty", entries.length > 0 && !hasHead && !live && "pr-6", (readOnly || checked) && "text-muted-foreground", checked && "line-through")}
      >
        {plain(text)}
      </p>
      {run && (
        <>
          <Stepper phase={run.phase} />
          {run.detail && (
            <p dir="auto" title={run.detail} className="line-clamp-2 text-xs break-words text-muted-foreground">
              {run.detail}
            </p>
          )}
        </>
      )}
      {notes.length > 0 && (
        <div className="flex flex-col gap-2 rounded-sm bg-status/10 p-2 text-xs">
          <ul className="flex flex-col gap-1">
            {notes.map((n, i) => (
              <li key={i} dir="auto" className="line-clamp-4 break-words">
                {plain(n.trim().replace(/^[-*+] /, "").replace(/^Question:\s*/i, ""))}
              </li>
            ))}
          </ul>
          {onAnswer && (
            <Button
              variant="outline"
              size="sm"
              className="self-start"
              onClick={(e) => {
                e.stopPropagation();
                onAnswer();
              }}
              onDoubleClick={(e) => e.stopPropagation()}
            >
              <MessageSquareReply />
              Answer
            </Button>
          )}
        </div>
      )}
      {marker && (
        <p className="flex items-center gap-1 text-xs text-muted-foreground">
          <marker.icon size={12} aria-hidden className="shrink-0" />
          <span className="min-w-0 truncate">{marker.text}</span>
        </p>
      )}
      {children}
      {(model || stamp || rating) && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {rating && (
            // The value and the scale share one cell, so showing the scale on hover moves nothing.
            <div className="grid shrink-0 items-center">
              {rating.value !== null && (
                <span title="Your rating" className="col-start-1 row-start-1 px-1 tabular-nums transition-opacity duration-(--duration-fast) group-focus-within/card:opacity-0 group-hover/card:opacity-0">
                  {rating.value}/5
                </span>
              )}
              <RatingScale
                value={rating.value}
                onChange={rating.onRate}
                className={cn("col-start-1 row-start-1 transition-opacity duration-(--duration-fast) group-focus-within/card:opacity-100 group-hover/card:opacity-100", "opacity-0")}
              />
            </div>
          )}
          {model && (
            <span title={model.explicit ? "Set on this item" : "The project's default"} className={cn("min-w-0 truncate", model.explicit && "font-medium text-foreground/80")}>
              {model.label}
            </span>
          )}
          {stamp && !live && (
            <span title={stampTitle} className="ml-auto shrink-0 tabular-nums">
              {ago(stamp)}
            </span>
          )}
        </div>
      )}
      {entries.length > 0 && <CardMenuButton entries={entries} open={menuOpen} onOpenChange={setMenuOpen} />}
    </div>
  );
}

/** Time since `since` (unix seconds); ticks every 15 seconds. */
export function Elapsed({ since, className }: { since: number; className?: string }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 15_000);
    return () => clearInterval(t);
  }, []);
  return <span className={cn("ml-auto shrink-0 text-muted-foreground tabular-nums", className)}>{elapsed(since)}</span>;
}
