import { useEffect, useRef, useState } from "react";
import type { LucideIcon } from "lucide-react";
import { StatusDot } from "@amit-kap/glaze/components/status-dot";
import { cn } from "@amit-kap/glaze/lib/utils";
import { CardMenuButton, type MenuEntry } from "./CardMenu";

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
  /** Running now: not draggable. */
  live?: boolean;
  children?: React.ReactNode;
  dragging?: boolean;
  /** Busy with something else (triage): not draggable, openable or deletable. */
  busy?: boolean;
  /** "Sonnet · medium"; fainter when it is the default. */
  model?: { label: string; explicit: boolean };
  /** Running now: what it is doing, and since when (unix seconds). */
  activity?: { text: string; since: number };
  /** When the card was created, already formatted. */
  created?: string;
  /** One muted line under the text. */
  marker?: { icon: LucideIcon; text: string };
  /** The menu's entries; `edit` and `answer` open the card's dialog. */
  menu?: (api: { edit: () => void; answer: () => void }) => MenuEntry[];
  /** Delete or Backspace on the focused card. */
  onDelete?: () => void;
  /** Double-click, Enter or the menu: open the card's dialog. */
  onOpen?: (focusAnswer?: boolean) => void;
  onDragStart?: (e: React.DragEvent) => void;
  onDragEnd?: () => void;
  onDragOver?: (e: React.DragEvent) => void;
}

/** Strip Markdown emphasis and code ticks for display only; the file keeps them. */
const plain = (s: string) => s.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1");

export function CardView({ id, type, title, text, body = "", checked, notes = [], readOnly, live, dragging, busy, model, created, activity, marker, menu, onDelete, onOpen, onDragStart, onDragEnd, onDragOver, children }: Props) {
  const [menuOpen, setMenuOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  // Busy cards (triage running) do not open; live and Done cards open to read.
  const fixed = readOnly || live || busy;
  const open = () => {
    if (!busy) onOpen?.();
  };

  const entries =
    menu && !readOnly && !busy
      ? menu({ edit: () => onOpen?.(), answer: () => onOpen?.(true) })
      : [];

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
        } else if ((e.key === "Delete" || e.key === "Backspace") && onDelete && !fixed) {
          e.preventDefault();
          onDelete();
        }
      }}
      className={cn(
        "group/card relative flex shrink-0 flex-col gap-2 rounded-md border border-border bg-card p-3 text-sm shadow-xs outline-none transition-colors duration-(--duration-fast)",
        live && "border-primary/50",
        !fixed && "cursor-grab hover:border-(--control-hover-border) focus-visible:border-ring active:cursor-grabbing",
        fixed && !busy && "focus-visible:border-ring",
        readOnly && "bg-transparent shadow-none",
        dragging && "opacity-40",
      )}
    >
      {(id || type || live) && (
        <div className={cn("flex items-center gap-2 text-xs text-muted-foreground", entries.length > 0 && "pr-6")}>
          {id && <span className="shrink-0 font-mono">{id}</span>}
          {type && <span className="min-w-0 truncate">{type}</span>}
          {live && <StatusDot state="busy" className="ml-auto" />}
        </div>
      )}
      {title && <p dir="auto" className={cn("line-clamp-3 text-sm font-medium break-words", readOnly && "text-muted-foreground")}>{plain(title)}</p>}
      <p dir="auto" title={body ? plain(body) : undefined} className={cn("line-clamp-4 break-words text-pretty", entries.length > 0 && !(id || type || live) && "pr-6", (readOnly || checked) && "text-muted-foreground", checked && "line-through")}>
        {plain(text)}
      </p>
      {notes.length > 0 && (
        <ul className="flex flex-col gap-1 border-l border-border pl-2 text-xs text-muted-foreground">
          {notes.map((n, i) => (
            <li key={i} dir="auto" className="break-words">
              {plain(n.trim().replace(/^[-*+] /, ""))}
            </li>
          ))}
        </ul>
      )}
      {marker && (
        <p className="flex items-center gap-1 text-xs text-muted-foreground">
          <marker.icon size={12} aria-hidden className="shrink-0" />
          <span className="min-w-0 truncate">{marker.text}</span>
        </p>
      )}
      {activity && (
        <p className="flex gap-2 text-xs text-muted-foreground">
          <span dir="auto" className="line-clamp-2 min-w-0 break-words" title={activity.text}>{activity.text}</span>
          <Elapsed since={activity.since} />
        </p>
      )}
      {(model || created) && (
        <p className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
          {model && <span className={cn("min-w-0 truncate", !model.explicit && "text-muted-foreground/60")}>{model.label}</span>}
          {created && <span className="ml-auto shrink-0 tabular-nums">{created}</span>}
        </p>
      )}
      {children}
      {entries.length > 0 && <CardMenuButton entries={entries} open={menuOpen} onOpenChange={setMenuOpen} />}
    </div>
  );
}

/** Time since `since` (unix seconds): "<1 min", "12 min", "1 h 5 min"; ticks every 15 seconds. */
function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);
  const min = Math.max(0, Math.floor((now / 1000 - since) / 60));
  const text = min < 1 ? "<1 min" : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
  return <span className="ml-auto shrink-0 tabular-nums">{text}</span>;
}
