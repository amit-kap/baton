import { useEffect, useRef, useState } from "react";
import type { LucideIcon } from "lucide-react";
import { StatusDot } from "@amit-kap/glaze/components/status-dot";
import { Input } from "@amit-kap/glaze/components/input";
import { Textarea } from "@amit-kap/glaze/components/textarea";
import { cn } from "@amit-kap/glaze/lib/utils";
import { CardMenuButton, type MenuEntry } from "./CardMenu";

interface Props {
  id: string | null;
  type: string | null;
  /** A heading shown above the text (changelog entries without an ID). */
  title?: string | null;
  /** The card's title, shown on the card. */
  text: string;
  /** The body, shown and edited only when the card is open. */
  body?: string;
  checked?: boolean | null;
  /** Lines shown on the card under the title (questions waiting for an answer). */
  notes?: string[];
  readOnly?: boolean;
  /** Running now: not draggable or editable. */
  live?: boolean;
  children?: React.ReactNode;
  dragging?: boolean;
  /** Busy with something else (triage): not draggable, editable or deletable. */
  busy?: boolean;
  /** One muted line under the text. */
  marker?: { icon: LucideIcon; text: string };
  /** The menu's entries; `edit` and `answer` are the card's own actions. */
  menu?: (api: { edit: () => void; answer: () => void }) => MenuEntry[];
  /** Delete or Backspace on the focused card. */
  onDelete?: () => void;
  onEdit?: (title: string, body: string) => void;
  onDragStart?: (e: React.DragEvent) => void;
  onDragEnd?: () => void;
  onDragOver?: (e: React.DragEvent) => void;
}

/** Strip Markdown emphasis and code ticks for display only; the file keeps them. */
const plain = (s: string) => s.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1");

export function CardView({ id, type, title, text, body = "", checked, notes = [], readOnly, live, dragging, busy, marker, menu, onDelete, onEdit, onDragStart, onDragEnd, onDragOver, children }: Props) {
  const [editing, setEditing] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [draft, setDraft] = useState(text);
  const [bodyDraft, setBodyDraft] = useState(body);
  const ref = useRef<HTMLInputElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!editing) return;
    const el = ref.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
  }, [editing]);

  const fixed = readOnly || live || busy;
  const start = () => {
    if (fixed) return;
    setDraft(text);
    setBodyDraft(body);
    setEditing(true);
  };
  const save = () => {
    setEditing(false);
    if (draft.trim() && (draft.trim() !== text || bodyDraft.trim() !== body.trim())) onEdit?.(draft, bodyDraft);
  };
  const editKeys = (e: React.KeyboardEvent, enterSaves: boolean) => {
    e.stopPropagation();
    if (e.key === "Enter" && (enterSaves ? !e.shiftKey : e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      save();
    } else if (e.key === "Escape") {
      e.preventDefault();
      setEditing(false);
    }
  };

  const entries =
    menu && !readOnly && !busy
      ? menu({
          edit: start,
          answer: () =>
            setTimeout(() => root.current?.querySelector<HTMLTextAreaElement>('textarea[aria-label="Answer"]')?.focus(), 50),
        })
      : [];

  const card = (
    <div
      ref={root}
      role="listitem"
      tabIndex={fixed ? -1 : 0}
      draggable={!fixed && !editing}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={onDragOver}
      onDoubleClick={start}
      onContextMenu={(e) => {
        // Right-click opens the same menu as the button. Base UI's ContextMenu
        // trigger swallowed mouse presses in WebKit (no drag, no button click).
        if (!entries.length || editing) return;
        e.preventDefault();
        setMenuOpen(true);
      }}
      onKeyDown={(e) => {
        if (editing || e.target !== e.currentTarget) return;
        if (e.key === "Enter") {
          e.preventDefault();
          start();
        } else if ((e.key === "Delete" || e.key === "Backspace") && onDelete && !fixed) {
          e.preventDefault();
          onDelete();
        }
      }}
      className={cn(
        "group/card relative flex shrink-0 flex-col gap-2 rounded-md border border-border bg-card p-3 text-sm shadow-xs outline-none transition-colors",
        live && "border-primary/50",
        !fixed && "cursor-grab hover:border-(--control-hover-border) focus-visible:border-ring active:cursor-grabbing",
        readOnly && "bg-transparent shadow-none",
        dragging && "opacity-40",
      )}
    >
      {(id || type || live) && (
        <div className={cn("flex items-center gap-2 text-xs text-muted-foreground", entries.length > 0 && "pr-6")}>
          {id && <span className="font-mono">{id}</span>}
          {type && <span className="truncate">{type}</span>}
          {live && <StatusDot state="busy" className="ml-auto" />}
        </div>
      )}
      {title && !editing && <p className="text-sm font-medium break-words">{plain(title)}</p>}
      {editing ? (
        <div
          ref={editor}
          className="flex flex-col gap-2"
          onBlur={(e) => {
            // Save when focus leaves the editor, not when it moves from title to body.
            if (!editor.current?.contains(e.relatedTarget as Node | null)) save();
          }}
        >
          <Input
            ref={ref}
            size="sm"
            value={draft}
            aria-label="Title"
            placeholder="Title"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => editKeys(e, true)}
            className="font-medium"
          />
          <Textarea
            value={bodyDraft}
            aria-label="Body"
            placeholder="Body"
            onChange={(e) => setBodyDraft(e.target.value)}
            onKeyDown={(e) => editKeys(e, false)}
            className="min-h-24 text-sm"
          />
        </div>
      ) : (
        <p title={body ? plain(body) : undefined} className={cn("line-clamp-4 break-words", entries.length > 0 && !(id || type || live) && "pr-6", (readOnly || checked) && "text-muted-foreground", checked && "line-through")}>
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
      {marker && !editing && (
        <p className="flex items-center gap-1 text-xs text-muted-foreground">
          <marker.icon size={12} aria-hidden className="shrink-0" />
          {marker.text}
        </p>
      )}
      {children}
      {entries.length > 0 && <CardMenuButton entries={entries} open={menuOpen} onOpenChange={setMenuOpen} />}
    </div>
  );

  return card;
}
