import { useRef, useState, type ReactNode, type RefObject } from "react";
import { Circle, CircleAlert, CircleCheck, CircleDashed, CircleDot, Send, Sparkles, Trash2, X, type LucideIcon } from "lucide-react";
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
import { agoLong } from "../lib/time";
import { EffortSelect, ModelSelect, OptionSelect, capital } from "./ModelSelects";
import { PHASE_LABEL } from "./RunControls";
import { Elapsed, STAGES, Stepper, stageOf } from "./CardView";
import { LiveGlyph } from "./ui/LiveGlyph";
import { TypeIcon, typeLabel } from "./ui/TypeIcon";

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
      updated?: number;
      /** Set while the card is running: adds Step and Attempt to the rail. */
      running?: { phase: string; attempt: number; since: number; detail?: string };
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
  /** Card key to unix seconds of the last change. */
  updated?: Record<string, number>;
  /** An Open card's place in the run order, by `card.key`; 1 runs next. */
  order?: Record<string, number>;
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

// ----- shared layout -----

type Status = "inbox" | "open" | "wip" | "done" | "needs";

const STATUS: Record<Status, { icon: LucideIcon; name: string }> = {
  inbox: { icon: CircleDashed, name: "Inbox" },
  open: { icon: Circle, name: "Open" },
  wip: { icon: CircleDot, name: "In progress" },
  done: { icon: CircleCheck, name: "Done" },
  needs: { icon: CircleAlert, name: "Needs input" },
};

/** The status of a column named in words (the read-only view only has the title). */
const statusOfName = (name: string): Status =>
  (Object.keys(STATUS) as Status[]).find((k) => STATUS[k].name.toLowerCase() === name.trim().toLowerCase()) ?? "inbox";

/** The shared dialog: header, content on the left, a rail of facts and settings on the right, one footer row. */
function Shell({
  status,
  columnName,
  lead,
  title,
  rail,
  onClose,
  start,
  end,
  extra,
  initialFocus,
  onKeyDown,
  children,
}: {
  status: Status;
  columnName: string;
  /** The item ID, or whatever stands in its place. */
  lead?: ReactNode;
  /** The visually hidden dialog title. */
  title: string;
  /** Rail rows; no rail when absent. */
  rail?: ReactNode;
  onClose: () => void;
  start?: ReactNode;
  end: ReactNode;
  extra?: ReactNode;
  initialFocus?: RefObject<HTMLElement | null>;
  onKeyDown?: (e: React.KeyboardEvent) => void;
  children: ReactNode;
}) {
  const Icon = STATUS[status].icon;
  return (
    <DialogContent
      showCloseButton={false}
      initialFocus={initialFocus}
      onKeyDown={onKeyDown}
      className={cn("max-h-[85vh] grid-rows-[auto_minmax(0,1fr)_auto] gap-4", rail ? "sm:max-w-4xl" : "sm:max-w-2xl")}
    >
      <DialogHeader className="flex-row items-center gap-2">
        <DialogTitle className="sr-only">{title}</DialogTitle>
        <span data-status={status} className="inline-flex h-6 items-center gap-1 rounded-full bg-status/15 px-2 text-xs font-medium text-status">
          <Icon size={12} aria-hidden />
          {columnName}
        </span>
        {lead}
        <Button variant="ghost" size="icon-sm" className="ml-auto" aria-label="Close" onClick={onClose}>
          <X />
        </Button>
      </DialogHeader>
      <div className="flex min-h-0 gap-6">
        <div className="-m-1 flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-1">{children}</div>
        {rail && <dl className="w-56 shrink-0 self-start overflow-y-auto border-l border-border pl-6">{rail}</dl>}
      </div>
      <DialogFooter className="sm:justify-between">
        <div className="flex items-center gap-2">{start}</div>
        <div className="flex flex-col-reverse gap-2 sm:flex-row">{end}</div>
      </DialogFooter>
      {extra}
    </DialogContent>
  );
}

/** One rail row. Put `id` and `labelledBy={`${id}-label`}` on the control inside. */
function Row({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="grid min-h-8 grid-cols-[4rem_minmax(0,1fr)] items-center gap-2">
      <dt id={`${id}-label`} className="text-xs text-muted-foreground">
        {label}
      </dt>
      <dd className="min-w-0 text-sm break-words">{children}</dd>
    </div>
  );
}

const Created = ({ seconds }: { seconds?: number }) =>
  seconds ? (
    <Row id="rail-created" label="Created">
      <time dateTime={new Date(seconds * 1000).toISOString()} title={formatCreated(seconds, true)}>
        {formatCreated(seconds)}
      </time>
    </Row>
  ) : null;

const Updated = ({ seconds }: { seconds?: number }) =>
  seconds ? (
    <Row id="rail-updated" label="Updated">
      <time dateTime={new Date(seconds * 1000).toISOString()} title={formatCreated(seconds, true)}>
        {agoLong(seconds)}
      </time>
    </Row>
  ) : null;

const typeOptions = (type: string) => (type ? TYPES : ["", ...TYPES]);

function TypeRow({ type, onChange, options }: { type: string; onChange: (t: string) => void; options: readonly string[] }) {
  return (
    <Row id="rail-type" label="Type">
      <OptionSelect
        id="rail-type"
        labelledBy="rail-type-label"
        label="Type"
        className="w-full"
        value={type}
        options={options}
        format={(t) => (t ? typeLabel(t) : "No type")}
        onChange={onChange}
      />
    </Row>
  );
}

function GroupRow({ group, groups, onChange }: { group: string | null; groups: string[]; onChange: (g: string) => void }) {
  return (
    <Row id="rail-group" label="Group">
      <OptionSelect id="rail-group" labelledBy="rail-group-label" label="Group" className="w-full" value={group ?? groups[0]} options={groups} onChange={onChange} />
    </Row>
  );
}

function SettingRows({ model, effort, onModel, onEffort }: { model: Model; effort: Effort; onModel: (m: Model) => void; onEffort: (e: Effort) => void }) {
  return (
    <>
      <Row id="rail-model" label="Model">
        <ModelSelect id="rail-model" labelledBy="rail-model-label" className="w-full" model={model} onModel={onModel} />
      </Row>
      <Row id="rail-effort" label="Effort">
        <EffortSelect id="rail-effort" labelledBy="rail-effort-label" className="w-full" effort={effort} onEffort={onEffort} />
      </Row>
    </>
  );
}

const ItemId = ({ id }: { id: string | null }) => (id ? <span className="font-mono text-sm text-muted-foreground">{id}</span> : null);

const plain = (s: string) => s.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1");

function Notes({ notes }: { notes: string[] }) {
  if (!notes.length) return null;
  return (
    <ul className="flex flex-col gap-2 border-l border-border pl-4 text-sm text-muted-foreground">
      {notes.map((n, i) => (
        <li key={i} dir="auto" className="break-words">
          {plain(n.trim().replace(/^[-*+] /, ""))}
        </li>
      ))}
    </ul>
  );
}

/** A title input with an optional error tied to it. */
function TitleField({
  value,
  onChange,
  onEnter,
  inputRef,
  error,
  errorId,
}: {
  value: string;
  onChange: (v: string) => void;
  onEnter: () => void;
  inputRef?: RefObject<HTMLInputElement | null>;
  error?: string | null;
  errorId?: string;
}) {
  return (
    <div className="flex flex-col gap-1">
      <Input
        ref={inputRef}
        autoFocus={!inputRef}
        dir="auto"
        aria-label="Title"
        placeholder="Title"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        value={value}
        className={TITLE}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onEnter();
          }
        }}
      />
      {error && (
        <p id={errorId} className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

function DiscardDialog({ open, onOpenChange, title, description, onDiscard }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; description: string; onDiscard: () => void }) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep editing</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onDiscard}>
            Discard
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

const DeleteButton = ({ onClick }: { onClick: () => void }) => (
  <Button variant="ghost" className="text-destructive hover:text-destructive" onClick={onClick}>
    <Trash2 />
    Delete
  </Button>
);

const saveKey = (run: () => void) => (e: React.KeyboardEvent) => {
  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
    e.preventDefault();
    run();
  }
};

// ----- read only -----

function ViewBody({ target, onClose, guard }: { target: Extract<DialogTarget, { kind: "view" }>; onClose: () => void; guard: RefObject<(() => void) | null> }) {
  guard.current = null;
  const { running, setting } = target;
  return (
    <Shell
      status={statusOfName(target.column)}
      columnName={target.column}
      lead={<ItemId id={target.id} />}
      title={target.id ?? target.title}
      onClose={onClose}
      end={
        <Button variant="outline" onClick={onClose}>
          Close
        </Button>
      }
      rail={
        <>
          {running && (
            <>
              {running.attempt > 1 && (
                <Row id="rail-attempt" label="Attempt">
                  {running.attempt}
                </Row>
              )}
            </>
          )}
          {target.type && (
            <Row id="rail-type" label="Type">
              <span className="inline-flex items-center gap-2">
                <TypeIcon type={target.type} />
                {typeLabel(target.type)}
              </span>
            </Row>
          )}
          {setting && (
            <>
              <Row id="rail-model" label="Model">
                {capital(setting.model)}
              </Row>
              <Row id="rail-effort" label="Effort">
                {capital(setting.effort)}
              </Row>
            </>
          )}
          <Created seconds={target.created} />
          <Updated seconds={target.updated} />
        </>
      }
    >
      <p dir="auto" className="text-base font-medium break-words whitespace-pre-wrap">
        {target.title}
      </p>
      {running && (
        <div data-status="wip" className="status-surface flex flex-col gap-2 rounded-md p-3">
          <div className="flex items-center gap-2 text-sm">
            <LiveGlyph className="text-status" />
            <span className="live-text font-medium">{PHASE_LABEL[running.phase] ?? running.phase}</span>
            <Elapsed since={running.since} className="text-xs" />
          </div>
          <Stepper phase={running.phase} />
          <ol aria-hidden className="flex gap-1 text-xs text-muted-foreground">
            {STAGES.map((s, i) => (
              <li key={s.label} className={cn("min-w-0 flex-1 truncate", i === stageOf(running.phase) && "font-medium text-status")}>
                {s.label}
              </li>
            ))}
          </ol>
          {running.detail && (
            <p dir="auto" className="text-xs break-words text-muted-foreground">
              {running.detail}
            </p>
          )}
        </div>
      )}
      {target.body && (
        <p dir="auto" className={cn(FIELD, "break-words whitespace-pre-wrap")}>
          {target.body}
        </p>
      )}
      <Notes notes={target.notes} />
    </Shell>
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
    <Shell
      status="inbox"
      columnName="Inbox"
      lead={<span className="text-sm text-muted-foreground">New item</span>}
      title="New Inbox item"
      onClose={close}
      onKeyDown={saveKey(add)}
      end={
        <>
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button disabled={!title.trim()} onClick={add}>
            Add
          </Button>
        </>
      }
      extra={<DiscardDialog open={discard} onOpenChange={setDiscard} title="Discard this item?" description="What you typed will be lost." onDiscard={onClose} />}
    >
      <TitleField value={title} onChange={setTitle} onEnter={add} />
      <Textarea dir="auto" aria-label="Body" placeholder="Details" value={body} onChange={(e) => setBody(e.target.value)} className={BODY} />
    </Shell>
  );
}

// ----- edit -----

function EditBody({
  target,
  board,
  created,
  updated,
  order,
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
    <Shell
      status={column}
      columnName={columnTitle(column)}
      lead={<ItemId id={card.id} />}
      title={card.id ?? "Edit card"}
      onClose={close}
      initialFocus={target.focusAnswer ? answerRef : titleRef}
      onKeyDown={saveKey(save)}
      rail={
        <>
          {card.id && <TypeRow type={type} onChange={setType} options={typeOptions(card.type ?? "")} />}
          {column === "open" && groups.length > 0 && <GroupRow group={group} groups={groups} onChange={setGroup} />}
          {card.id && <SettingRows model={model} effort={effort} onModel={setModel} onEffort={setEffort} />}
          {order?.[card.key] && (
            <Row id="rail-order" label="Run order">
              {order[card.key] === 1 ? "Runs next" : `Number ${order[card.key]}`}
            </Row>
          )}
          <Created seconds={created[cardKey(card)]} />
          <Updated seconds={updated?.[cardKey(card)]} />
        </>
      }
      start={
        <>
          <DeleteButton onClick={() => onDelete(card)} />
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
        </>
      }
      end={
        <>
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button disabled={!title.trim() || saving} onClick={save}>
            Save
          </Button>
        </>
      }
      extra={
        <DiscardDialog open={discard} onOpenChange={setDiscard} title="Discard changes?" description={`Your edits to ${card.id ?? "this card"} will be lost.`} onDiscard={onClose} />
      }
    >
      <TitleField inputRef={titleRef} value={title} onChange={setTitle} onEnter={save} />
      {withBody ? (
        <Textarea dir="auto" aria-label="Body" placeholder="Details" value={body} onChange={(e) => setBody(e.target.value)} className={BODY} />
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
    </Shell>
  );
}

// ----- triage proposal -----

function ProposalBody({
  target,
  board,
  created,
  updated,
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
  const [error, setError] = useState<{ field: "id" | "title"; message: string } | null>(null);
  const idRef = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);

  const fail = (field: "id" | "title", message: string) => {
    setError({ field, message });
    (field === "id" ? idRef : titleRef).current?.focus();
  };
  const accept = () => {
    const wanted = id.trim();
    if (!isId(wanted)) return fail("id", "Use an ID like U22");
    if (idInUse(backlog, changelog, wanted)) return fail("id", `${wanted} is already used`);
    if (!text.trim()) return fail("title", "Write a title");
    onAccept(card, spot, { id: wanted, type, group, text, body }, { model, effort });
  };

  return (
    <Shell
      status="inbox"
      columnName="Inbox"
      title="Triage proposal"
      onClose={onClose}
      onKeyDown={saveKey(accept)}
      lead={
        <div className="relative">
          <Input
            ref={idRef}
            size="sm"
            aria-label="ID"
            aria-invalid={error?.field === "id" ? true : undefined}
            aria-describedby={error?.field === "id" ? "proposal-id-error" : undefined}
            value={id}
            className="w-24 font-mono"
            onChange={(e) => {
              setId(e.target.value);
              setTouched(true);
              setError(null);
            }}
          />
          {error?.field === "id" && (
            <p id="proposal-id-error" className="absolute top-full left-0 mt-1 text-xs whitespace-nowrap text-destructive">
              {error.message}
            </p>
          )}
        </div>
      }
      rail={
        <>
          <TypeRow type={type} onChange={setType} options={TYPES} />
          {groups.length > 0 && (
            <GroupRow
              group={group}
              groups={groups}
              onChange={(g) => {
                setGroup(g);
                if (!touched) setId(suggest(g));
                setError(null);
              }}
            />
          )}
          <SettingRows model={model} effort={effort} onModel={setModel} onEffort={setEffort} />
          <Created seconds={created[cardKey(card)]} />
          <Updated seconds={updated?.[cardKey(card)]} />
        </>
      }
      start={result.duplicateOf ? <DeleteButton onClick={() => onDelete(card)} /> : undefined}
      end={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={accept}>Accept</Button>
        </>
      }
    >
      {result.duplicateOf && <p className="text-sm text-muted-foreground">Duplicate of {result.duplicateOf}?</p>}
      <TitleField
        inputRef={titleRef}
        value={text}
        onChange={(v) => {
          setText(v);
          setError(null);
        }}
        onEnter={accept}
        error={error?.field === "title" ? error.message : null}
        errorId="proposal-title-error"
      />
      <Textarea dir="auto" aria-label="Body" placeholder="Details" value={body} onChange={(e) => setBody(e.target.value)} className={BODY} />
    </Shell>
  );
}
