import { useRef, useState, type RefObject } from "react";
import { Send, Sparkles, Trash2 } from "lucide-react";
import { Button } from "@amit-kap/glaze/components/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@amit-kap/glaze/components/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@amit-kap/glaze/components/alert-dialog";
import { Input } from "@amit-kap/glaze/components/input";
import { Textarea } from "@amit-kap/glaze/components/textarea";
import { cn } from "@amit-kap/glaze/lib/utils";
import {
  TYPES,
  groupLetter,
  idInUse,
  isId,
  nextId,
  settingFor,
  settingLabel,
  type Board,
  type Card,
  type CardEdit,
  type CardSettings,
  type ColumnId,
  type Effort,
  type Model,
  type Triaged,
  type TriageResult,
  cardKey,
  formatCreated,
} from "../lib/backlog";
import { ModelSelects, OptionSelect } from "./ModelSelects";

/** Where a triaged card lands unless Amit picks another group. */
export interface Spot {
  group: string | null;
  beforeRaw: string | null;
}

export interface Setting {
  model: Model;
  effort: Effort;
}

export type DialogTarget =
  /** A card Amit can change. */
  | { kind: "edit"; card: Card; column: ColumnId; focusAnswer?: boolean }
  /** A card that is running or done: text only. */
  | {
      kind: "view";
      id: string | null;
      type: string | null;
      column: string;
      title: string;
      body: string;
      notes: string[];
      setting?: Setting;
      created?: number;
    }
  /** The model's proposal for an Inbox card. */
  | { kind: "proposal"; card: Card; spot: Spot; result: TriageResult }
  /** A new Inbox note. */
  | { kind: "new" };

interface Props {
  target: DialogTarget | null;
  board: Board;
  backlog: string;
  changelog: string | null;
  settings: CardSettings;
  created: Record<string, number>;
  columnTitle: (column: ColumnId) => string;
  onClose: () => void;
  /** `setting` is set only when the model or effort changed. */
  /** Resolves true when everything was written. */
  onSave: (card: Card, edit: CardEdit, withBody: boolean, setting: Setting | null) => Promise<boolean>;
  onAnswer?: (id: string, answer: string) => Promise<void>;
  onDelete: (card: Card) => void;
  /** Triage an Inbox card; the dialog closes and the proposal opens when ready. `edit` carries unsaved edits, saved first. */
  onTriage?: (card: Card, edit?: CardEdit) => Promise<void> | void;
  onAccept: (card: Card, spot: Spot, t: Triaged, setting: Setting) => void;
  /** Adds a note to the Inbox: the title, then the body. */
  onAdd: (title: string, body: string) => void;
}

const FIELD = "text-sm leading-6";
const TITLE = "h-10 text-base! font-medium";
const BODY = "min-h-72 text-sm leading-6";

/** The card editor: one Dialog for editing, reading and triage proposals. */
export function CardDialog(props: Props) {
  const { target, onClose } = props;
  // Esc and a click on the backdrop go through the editor's own close, which asks before discarding.
  const guard = useRef<(() => void) | null>(null);
  return (
    <Dialog open={!!target} onOpenChange={(open) => !open && (guard.current ? guard.current() : onClose())}>
      {target && <Content key={targetKey(target)} {...props} guard={guard} target={target} />}
    </Dialog>
  );
}

const targetKey = (t: DialogTarget) => (t.kind === "new" ? "new" : t.kind === "view" ? `view:${t.id}:${t.title}` : `${t.kind}:${t.card.key}`);

type Inner = Props & { guard: RefObject<(() => void) | null> };

function Content({ target, ...rest }: Inner & { target: DialogTarget }) {
  if (target.kind === "view") return <ViewBody target={target} onClose={rest.onClose} guard={rest.guard} />;
  if (target.kind === "new") return <NewBody onClose={rest.onClose} onAdd={rest.onAdd} guard={rest.guard} />;
  if (target.kind === "proposal") return <ProposalBody target={target} {...rest} />;
  return <EditBody target={target} {...rest} />;
}

// ----- read only -----

function ViewBody({ target, onClose, guard }: { target: Extract<DialogTarget, { kind: "view" }>; onClose: () => void; guard: RefObject<(() => void) | null> }) {
  guard.current = null;
  return (
    <DialogContent showCloseButton={false} className="max-h-[85vh] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-3xl">
      <DialogHeader className="flex-row flex-wrap items-center gap-2">
        <DialogTitle className="sr-only">{target.id ?? target.title}</DialogTitle>
        {target.id && <span className="font-mono text-sm text-muted-foreground">{target.id}</span>}
        {target.type && <span className="text-sm text-muted-foreground">{target.type}</span>}
        <span className="text-sm text-muted-foreground">{target.column}</span>
        <CreatedAt seconds={target.created} />
        {target.setting && (
          <span className="ml-auto text-sm text-muted-foreground">
            {settingLabel(target.setting.model, target.setting.effort)}
          </span>
        )}
      </DialogHeader>
      <div className="flex min-h-0 flex-col gap-4 overflow-y-auto">
        <p dir="auto" className="text-base font-medium break-words whitespace-pre-wrap">{target.title}</p>
        {target.body && <p dir="auto" className={cn(FIELD, "break-words whitespace-pre-wrap")}>{target.body}</p>}
        <Notes notes={target.notes} />
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          Close
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

const plain = (s: string) => s.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1");

function Notes({ notes }: { notes: string[] }) {
  if (!notes.length) return null;
  return (
    <ul className="flex flex-col gap-2 border-l border-border pl-3 text-sm text-muted-foreground">
      {notes.map((n, i) => (
        <li key={i} dir="auto" className="break-words">
          {plain(n.trim().replace(/^[-*+] /, ""))}
        </li>
      ))}
    </ul>
  );
}

// ----- new Inbox note -----

function NewBody({ onClose, onAdd, guard }: { onClose: () => void; onAdd: (title: string, body: string) => void; guard: RefObject<(() => void) | null> }) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [discard, setDiscard] = useState(false);
  const dirty = !!(title.trim() || body.trim());
  const close = () => (dirty ? setDiscard(true) : onClose());
  guard.current = close;
  const add = () => {
    if (!title.trim()) return;
    onAdd(title, body);
    onClose();
  };
  return (
    <DialogContent
      showCloseButton={false}
      className="max-h-[85vh] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-3xl"
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          add();
        }
      }}
    >
      <DialogHeader className="flex-row flex-wrap items-center gap-2">
        <DialogTitle className="sr-only">New Inbox item</DialogTitle>
        <span className="text-sm text-muted-foreground">New item</span>
        <span className="text-sm text-muted-foreground">Inbox</span>
      </DialogHeader>
      <div className="-m-1 flex min-h-0 flex-col gap-4 overflow-y-auto p-1">
        <Input
          autoFocus
          dir="auto" aria-label="Title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className={TITLE}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
        />
        <Textarea dir="auto" aria-label="Body" value={body} onChange={(e) => setBody(e.target.value)} className={BODY} />
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={close}>
          Cancel
        </Button>
        <Button disabled={!title.trim()} onClick={add}>
          Add
        </Button>
      </DialogFooter>
      <AlertDialog open={discard} onOpenChange={setDiscard}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Discard this item?</AlertDialogTitle>
            <AlertDialogDescription>What you typed will be lost.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={onClose}>
              Discard
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </DialogContent>
  );
}

// ----- edit -----

function EditBody({
  target,
  board,
  created,
  settings,
  columnTitle,
  onClose,
  onSave,
  onAnswer,
  onDelete,
  onTriage,
  guard,
}: Inner & { target: Extract<DialogTarget, { kind: "edit" }> }) {
  const { card, column } = target;
  const groups = board.sections.find((s) => s.column === "open")?.groups.map((g) => g.title) ?? [];
  const initial = settingFor(settings, card.id);
  // A needs-input card's lines are the question and answers: shown, not edited.
  const withBody = column !== "needs";
  const [title, setTitle] = useState(card.text);
  const [body, setBody] = useState(card.body);
  const [type, setType] = useState(card.type ?? "");
  const [group, setGroup] = useState(card.group);
  const [model, setModel] = useState<Model>(initial.model);
  const [effort, setEffort] = useState<Effort>(initial.effort);
  const [answer, setAnswer] = useState("");
  const [sending, setSending] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [saving, setSaving] = useState(false);
  const answerRef = useRef<HTMLTextAreaElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);

  const settingChanged = model !== initial.model || effort !== initial.effort;
  const dirty =
    title !== card.text || (withBody && body.trim() !== card.body.trim()) || type !== (card.type ?? "") || group !== card.group || settingChanged;

  const close = () => (dirty ? setDiscard(true) : onClose());
  guard.current = close;
  const save = async () => {
    if (!title.trim() || saving) return;
    if (!dirty) return onClose();
    setSaving(true);
    try {
      const edit = { title, body, type: card.id ? type : undefined, group: column === "open" && groups.length ? group : undefined };
      if (await onSave(card, edit, withBody, settingChanged ? { model, effort } : null)) onClose();
    } finally {
      setSaving(false);
    }
  };
  const send = async () => {
    if (!card.id || !onAnswer || !answer.trim() || sending) return;
    setSending(true);
    try {
      await onAnswer(card.id, answer.trim());
      onClose();
    } catch {
      setSending(false);
    }
  };

  return (
    <DialogContent
      showCloseButton={false}
      initialFocus={target.focusAnswer ? answerRef : titleRef}
      className="max-h-[85vh] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-3xl"
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          save();
        }
      }}
    >
      <DialogHeader className="flex-row flex-wrap items-center gap-2">
        <DialogTitle className="sr-only">{card.id ?? "Edit card"}</DialogTitle>
        {card.id && <span className="font-mono text-sm text-muted-foreground">{card.id}</span>}
        {card.id && (
          <OptionSelect label="Type" value={type} options={type ? TYPES : ["", ...TYPES]} format={(t) => t || "none"} onChange={setType} />
        )}
        {column === "open" && groups.length > 0 && (
          <OptionSelect label="Group" value={group ?? groups[0]} options={groups} onChange={setGroup} />
        )}
        <span className="text-sm text-muted-foreground">{columnTitle(column)}</span>
        <CreatedAt seconds={created[cardKey(card)]} />
        {card.id && <ModelSelects className="ml-auto" model={model} effort={effort} onModel={setModel} onEffort={setEffort} />}
      </DialogHeader>
      <div className="-m-1 flex min-h-0 flex-col gap-4 overflow-y-auto p-1">
        <Input ref={titleRef} dir="auto" aria-label="Title" value={title} onChange={(e) => setTitle(e.target.value)} className={TITLE} onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            save();
          }
        }} />
        {withBody ? (
          <Textarea dir="auto" aria-label="Body" value={body} onChange={(e) => setBody(e.target.value)} className={BODY} />
        ) : (
          <>
            <Notes notes={card.extra} />
            {card.id && onAnswer && (
              <div className="flex flex-col gap-2">
                <Textarea
                  ref={answerRef}
                  dir="auto"
                  aria-label="Answer"
                  value={answer}
                  onChange={(e) => setAnswer(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
                      e.preventDefault();
                      send();
                    }
                  }}
                  className="min-h-24 text-sm leading-6"
                />
                <Button className="self-end" disabled={!answer.trim() || sending} onClick={send}>
                  <Send />
                  Send
                </Button>
              </div>
            )}
          </>
        )}
      </div>
      <DialogFooter className="sm:justify-between">
        <div className="flex gap-2">
          <Button variant="ghost" className="text-destructive hover:text-destructive" onClick={() => onDelete(card)}>
            <Trash2 />
            Delete
          </Button>
          {column === "inbox" && onTriage && (
            <Button
              variant="outline"
              disabled={!title.trim() || saving}
              title={dirty ? "Saves your edits, then triages" : undefined}
              onClick={async () => {
                setSaving(true);
                try {
                  await onTriage(card, dirty ? { title, body } : undefined);
                  onClose();
                } catch {
                  setSaving(false);
                }
              }}
            >
              <Sparkles />
              Triage
            </Button>
          )}
        </div>
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button disabled={!title.trim() || saving} onClick={save}>
            Save
          </Button>
        </div>
      </DialogFooter>
      <AlertDialog open={discard} onOpenChange={setDiscard}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Discard changes?</AlertDialogTitle>
            <AlertDialogDescription>Your edits to {card.id ?? "this card"} will be lost.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={onClose}>
              Discard
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </DialogContent>
  );
}

// ----- triage proposal -----

function ProposalBody({
  target,
  board,
  created,
  backlog,
  changelog,
  onClose,
  onDelete,
  onAccept,
  guard,
}: Inner & { target: Extract<DialogTarget, { kind: "proposal" }> }) {
  const { card, spot, result } = target;
  guard.current = null;
  const groups = board.sections.find((s) => s.column === "open")?.groups.map((g) => g.title) ?? [];
  const suggest = (g: string | null) => nextId(backlog, changelog, groupLetter(board, g) ?? result.letter);
  const [group, setGroup] = useState<string | null>(result.group);
  const [id, setId] = useState(() => suggest(result.group));
  const [touched, setTouched] = useState(false);
  const [type, setType] = useState(result.type);
  const [text, setText] = useState(result.text);
  const [body, setBody] = useState(result.body);
  const [model, setModel] = useState<Model>(result.model);
  const [effort, setEffort] = useState<Effort>(result.effort);
  const [error, setError] = useState<string | null>(null);

  const accept = () => {
    const wanted = id.trim();
    if (!isId(wanted)) return setError("Use an ID like U22");
    if (idInUse(backlog, changelog, wanted)) return setError(`${wanted} is already used`);
    if (!text.trim()) return setError("Write a title");
    onAccept(card, spot, { id: wanted, type, group, text, body }, { model, effort });
  };

  return (
    <DialogContent
      showCloseButton={false}
      className="max-h-[85vh] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-3xl"
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          accept();
        }
      }}
    >
      <DialogHeader className="flex-row flex-wrap items-center gap-2">
        <DialogTitle className="sr-only">Triage proposal</DialogTitle>
        <Input
          size="sm"
          aria-label="ID"
          value={id}
          className="w-24 font-mono"
          onChange={(e) => {
            setId(e.target.value);
            setTouched(true);
            setError(null);
          }}
        />
        <OptionSelect label="Type" value={type} options={TYPES} onChange={setType} />
        {groups.length > 0 && (
          <OptionSelect
            label="Group"
            value={group ?? groups[0]}
            options={groups}
            onChange={(g) => {
              setGroup(g);
              if (!touched) setId(suggest(g));
              setError(null);
            }}
          />
        )}
        <span className="text-sm text-muted-foreground">Inbox</span>
        <CreatedAt seconds={created[cardKey(target.card)]} />
        <ModelSelects className="ml-auto" model={model} effort={effort} onModel={setModel} onEffort={setEffort} />
      </DialogHeader>
      <div className="-m-1 flex min-h-0 flex-col gap-4 overflow-y-auto p-1">
        {result.duplicateOf && <p className="text-sm text-muted-foreground">Duplicate of {result.duplicateOf}?</p>}
        <Input
          dir="auto" aria-label="Title"
          value={text}
          className={TITLE}
          onChange={(e) => {
            setText(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              accept();
            }
          }}
        />
        <Textarea dir="auto" aria-label="Body" value={body} onChange={(e) => setBody(e.target.value)} className={BODY} />
        {error && <p className="text-sm text-destructive">{error}</p>}
      </div>
      <DialogFooter className="sm:justify-between">
        {result.duplicateOf ? (
          <Button variant="ghost" className="text-destructive hover:text-destructive" onClick={() => onDelete(card)}>
            <Trash2 />
            Delete
          </Button>
        ) : (
          <span />
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={accept}>
            Accept
          </Button>
        </div>
      </DialogFooter>
    </DialogContent>
  );
}

/** The full created date and time, muted, in a dialog header. */
function CreatedAt({ seconds }: { seconds?: number }) {
  if (!seconds) return null;
  return (
    <time className="text-sm text-muted-foreground tabular-nums" dateTime={new Date(seconds * 1000).toISOString()}>
      {formatCreated(seconds, true)}
    </time>
  );
}
