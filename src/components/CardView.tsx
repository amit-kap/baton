import { useEffect, useRef, useState } from "react";
import { Badge } from "@amit-kap/glaze/components/badge";
import { Textarea } from "@amit-kap/glaze/components/textarea";
import { cn } from "@amit-kap/glaze/lib/utils";

interface Props {
  id: string | null;
  type: string | null;
  text: string;
  checked?: boolean | null;
  extraLines?: number;
  readOnly?: boolean;
  dragging?: boolean;
  onEdit?: (text: string) => void;
  onDragStart?: (e: React.DragEvent) => void;
  onDragEnd?: () => void;
  onDragOver?: (e: React.DragEvent) => void;
}

/** Strip Markdown emphasis and code ticks for display only; the file keeps them. */
const plain = (s: string) => s.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1");

export function CardView({ id, type, text, checked, extraLines = 0, readOnly, dragging, onEdit, onDragStart, onDragEnd, onDragOver }: Props) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(text);
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!editing) return;
    const el = ref.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
  }, [editing]);

  const start = () => {
    if (readOnly) return;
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
      tabIndex={readOnly ? -1 : 0}
      draggable={!readOnly && !editing}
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
        "flex flex-col gap-2 rounded-lg border border-border bg-card p-3 text-sm outline-none",
        !readOnly && "cursor-grab hover:border-[var(--control-hover-border)] focus-visible:border-ring active:cursor-grabbing",
        readOnly && "bg-transparent",
        dragging && "opacity-40",
      )}
    >
      {(id || type) && (
        <div className="flex items-center gap-2">
          {id && <span className="font-mono text-xs font-medium">{id}</span>}
          {type && (
            <Badge variant="outline" className="font-mono">
              {type}
            </Badge>
          )}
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
      {extraLines > 0 && !editing && <span className="text-xs text-muted-foreground">+{extraLines} lines</span>}
    </div>
  );
}
