import { useEffect, useRef, useState } from "react";
import { StatusDot } from "@amit-kap/glaze/components/status-dot";
import { Textarea } from "@amit-kap/glaze/components/textarea";
import { cn } from "@amit-kap/glaze/lib/utils";

interface Props {
  id: string | null;
  type: string | null;
  text: string;
  checked?: boolean | null;
  /** Continuation lines, as written (questions, answers, steps). */
  notes?: string[];
  readOnly?: boolean;
  /** Running now: not draggable or editable. */
  live?: boolean;
  children?: React.ReactNode;
  dragging?: boolean;
  onEdit?: (text: string) => void;
  onDragStart?: (e: React.DragEvent) => void;
  onDragEnd?: () => void;
  onDragOver?: (e: React.DragEvent) => void;
}

/** Strip Markdown emphasis and code ticks for display only; the file keeps them. */
const plain = (s: string) => s.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1");

export function CardView({ id, type, text, checked, notes = [], readOnly, live, dragging, onEdit, onDragStart, onDragEnd, onDragOver, children }: Props) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(text);
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!editing) return;
    const el = ref.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
  }, [editing]);

  const fixed = readOnly || live;
  const start = () => {
    if (fixed) return;
    setDraft(text);
    setEditing(true);
  };
  const save = () => {
    setEditing(false);
    if (draft.trim() && draft.trim() !== text) onEdit?.(draft);
  };

  return (
    <div
      role="listitem"
      tabIndex={fixed ? -1 : 0}
      draggable={!fixed && !editing}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={onDragOver}
      onDoubleClick={start}
      onKeyDown={(e) => {
        if (!editing && e.key === "Enter") {
          e.preventDefault();
          start();
        }
      }}
      className={cn(
        "flex shrink-0 flex-col gap-2 rounded-md border border-border bg-card p-3 text-sm shadow-xs outline-none transition-colors",
        live && "border-primary/50",
        !fixed && "cursor-grab hover:border-(--control-hover-border) focus-visible:border-ring active:cursor-grabbing",
        readOnly && "bg-transparent shadow-none",
        dragging && "opacity-40",
      )}
    >
      {(id || type || live) && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {id && <span className="font-mono">{id}</span>}
          {type && <span className="truncate">{type}</span>}
          {live && <StatusDot state="busy" className="ml-auto" />}
        </div>
      )}
      {editing ? (
        <Textarea
          ref={ref}
          value={draft}
          aria-label="Card text"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              save();
            } else if (e.key === "Escape") {
              e.preventDefault();
              setEditing(false);
            }
          }}
          className="min-h-24 text-sm"
        />
      ) : (
        <p className={cn("line-clamp-6 break-words", (readOnly || checked) && "text-muted-foreground", checked && "line-through")}>
          {plain(text)}
        </p>
      )}
      {notes.length > 0 && !editing && (
        <ul className="flex flex-col gap-1 border-l border-border pl-2 text-xs text-muted-foreground">
          {notes.map((n, i) => (
            <li key={i} className="break-words">
              {plain(n.trim().replace(/^[-*+] /, ""))}
            </li>
          ))}
        </ul>
      )}
      {children}
    </div>
  );
}
