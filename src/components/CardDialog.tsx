import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Circle, CircleAlert, CircleCheck, CircleDashed, CircleDot, Send, Sparkles, Trash2, X, type LucideIcon } from "lucide-react";
import { Button } from "@amit-kap/glaze/components/button";
import { Dialog, DialogContent, DialogTitle } from "@amit-kap/glaze/components/dialog";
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
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from "@amit-kap/glaze/components/input-group";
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
import { RATING_TAGS, type Rating, type RatingPatch, type Ratings } from "../lib/ratings";
import { agoLong } from "../lib/time";
import { EffortSelect, ModelSelect, OptionSelect, capital } from "./ModelSelects";
import { PHASE_LABEL } from "./RunStatus";
import { Elapsed, STAGES, Stepper, stageOf } from "./CardView";
import { LiveGlyph } from "./ui/LiveGlyph";
import { RatingScale } from "./ui/RatingScale";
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
      /** A Done entry's rating key: the dialog then rates it. */
      ratingKey?: string;
      created?: number;
      updated?: number;
      /** Set while the card is running: adds the live panel. */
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
  /** Ratings of Done items by rating key, and how to change one (`null` removes it). */
  ratings?: Ratings;
  onRate?: (key: string, patch: RatingPatch | null) => void;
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

// Title and body are edited in place: they look like the text they are, with no box around them.
const INLINE = "w-full resize-none overflow-hidden bg-transparent outline-none placeholder:text-muted-foreground/70";
const TITLE = "text-xl/7 font-semibold";
const BODY = "text-sm/6";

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
  if (target.kind === "view") return <ViewBody target={target} onClose={rest.onClose} guard={rest.guard} ratings={rest.ratings} onRate={rest.onRate} />;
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

/**
 * The shared dialog, one column top to bottom: where the item is and its ID, the title, the text,
 * its properties, then the actions.
 */
function Shell({
  status,
  columnName,
  lead,
  meta,
  title,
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
  /** Beside the status: the item ID and what else places the item. */
  lead?: ReactNode;
  /** At the end of the header, before Close: when the item was created and changed. */
  meta?: ReactNode;
  /** The visually hidden dialog title. */
  title: string;
  onClose: () => void;
  /** The actions, in a row at the bottom: `start` on the left, `end` on the right. A dialog with none is closed from its header. */
  start?: ReactNode;
  end?: ReactNode;
  extra?: ReactNode;
  initialFocus?: RefObject<HTMLElement | null>;
  onKeyDown?: (e: React.KeyboardEvent) => void;
  children: ReactNode;
}) {
  const Icon = STATUS[status].icon;
  return (
    <DialogContent showCloseButton={false} initialFocus={initialFocus} onKeyDown={onKeyDown} className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
      <div className="flex h-12 shrink-0 items-center gap-2 pr-3 pl-5">
        <DialogTitle className="sr-only">{title}</DialogTitle>
        <span data-status={status} className="inline-flex h-6 items-center gap-1 rounded-full bg-status/15 px-2 text-xs font-medium text-status">
          <Icon size={12} aria-hidden />
          {columnName}
        </span>
        {lead}
        <div className="ml-auto flex min-w-0 items-center gap-2">
          {meta}
          <Button variant="ghost" size="icon" className="shrink-0 text-muted-foreground" aria-label="Close" onClick={onClose}>
            <X />
          </Button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 pb-5">{children}</div>
      {(start || end) && (
        <div className="flex shrink-0 items-center gap-2 border-t border-border px-5 py-3">
          {start}
          <div className="ml-auto flex items-center gap-2">{end}</div>
        </div>
      )}
      {extra}
    </DialogContent>
  );
}

/** Keeps a textarea as tall as its text. */
function useAutosize(ref: RefObject<HTMLTextAreaElement | null>, value: string) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [ref, value]);
}

/** The title, edited in place at heading size. Enter confirms; it never holds a line break. */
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
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  error?: string | null;
  errorId?: string;
}) {
  const own = useRef<HTMLTextAreaElement>(null);
  const ref = inputRef ?? own;
  useAutosize(ref, value);
  return (
    <div className="flex flex-col gap-1">
      <textarea
        ref={ref}
        rows={1}
        autoFocus={!inputRef}
        dir="auto"
        aria-label="Title"
        placeholder="Title"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        value={value}
        className={cn(INLINE, TITLE)}
        onChange={(e) => onChange(e.target.value.replace(/\n/g, " "))}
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

/** The item's text, edited in place. */
function BodyField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useAutosize(ref, value);
  return (
    <textarea ref={ref} rows={3} dir="auto" aria-label="Details" placeholder="Add details" value={value} onChange={(e) => onChange(e.target.value)} className={cn(INLINE, BODY, "min-h-24")} />
  );
}

/** The properties under the text: a name and its value each, side by side, wrapping when the dialog is narrow. */
const Properties = ({ children }: { children: ReactNode }) => <div className="flex flex-wrap items-center gap-x-4 gap-y-1">{children}</div>;

/** One property. `id` names the control inside for its label. */
function Property({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="flex h-8 items-center gap-1">
      <span id={`${id}-label`} className="text-xs text-muted-foreground">
        {label}
      </span>
      <span className="text-sm">{children}</span>
    </div>
  );
}

const typeOptions = (type: string) => (type ? TYPES : ["", ...TYPES]);

function TypeProperty({ type, onChange, options }: { type: string; onChange: (t: string) => void; options: readonly string[] }) {
  return (
    <Property id="prop-type" label="Type">
      <OptionSelect quiet id="prop-type" labelledBy="prop-type-label" label="Type" value={type} options={options} format={(t) => (t ? typeLabel(t) : "No type")} onChange={onChange} />
    </Property>
  );
}

function GroupProperty({ group, groups, onChange }: { group: string | null; groups: string[]; onChange: (g: string) => void }) {
  return (
    <Property id="prop-group" label="Group">
      <OptionSelect quiet id="prop-group" labelledBy="prop-group-label" label="Group" className="max-w-48" value={group ?? groups[0]} options={groups} onChange={onChange} />
    </Property>
  );
}

function SettingProperties({ model, effort, onModel, onEffort }: { model: Model; effort: Effort; onModel: (m: Model) => void; onEffort: (e: Effort) => void }) {
  return (
    <>
      <Property id="prop-model" label="Model">
        <ModelSelect quiet id="prop-model" labelledBy="prop-model-label" model={model} onModel={onModel} />
      </Property>
      <Property id="prop-effort" label="Effort">
        <EffortSelect quiet id="prop-effort" labelledBy="prop-effort-label" effort={effort} onEffort={onEffort} />
      </Property>
    </>
  );
}

/** When the item was created and last changed: one quiet line at the end of the header. */
function Dates({ created, updated }: { created?: number; updated?: number }) {
  if (!created && !updated) return null;
  const time = (seconds: number, text: string) => (
    <time dateTime={new Date(seconds * 1000).toISOString()} title={formatCreated(seconds, true)}>
      {text}
    </time>
  );
  return (
    <p className="truncate text-xs text-muted-foreground">
      {created && <>Created {time(created, formatCreated(created))}</>}
      {created && updated && " · "}
      {updated && <>Updated {time(updated, agoLong(updated))}</>}
    </p>
  );
}

const ItemId = ({ id }: { id: string | null }) => (id ? <span className="font-mono text-sm text-muted-foreground">{id}</span> : null);

const ordinal = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`;

const plain = (s: string) => s.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1");

/** The lines under an item. `asked`: they are the runner's question, waiting for an answer. */
function Notes({ notes, asked }: { notes: string[]; asked?: boolean }) {
  if (!notes.length) return null;
  return (
    <ul data-status={asked ? "needs" : undefined} className={cn("flex flex-col gap-2 text-sm", asked ? "rounded-md bg-status/10 p-3" : "text-muted-foreground")}>
      {notes.map((n, i) => (
        <li key={i} dir="auto" className="break-words">
          {plain(n.trim().replace(/^[-*+] /, ""))}
        </li>
      ))}
    </ul>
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

function ViewBody({
  target,
  onClose,
  guard,
  ratings,
  onRate,
}: {
  target: Extract<DialogTarget, { kind: "view" }>;
  onClose: () => void;
  guard: RefObject<(() => void) | null>;
  ratings?: Ratings;
  onRate?: (key: string, patch: RatingPatch | null) => void;
}) {
  guard.current = null;
  const { running, setting, ratingKey } = target;
  return (
    <Shell
      status={statusOfName(target.column)}
      columnName={target.column}
      lead={
        <>
          <ItemId id={target.id} />
          {running && running.attempt > 1 && <span className="text-xs text-muted-foreground">attempt {running.attempt}</span>}
        </>
      }
      title={target.id ?? target.title}
      meta={<Dates created={target.created} updated={target.updated} />}
      onClose={onClose}
    >
      <h2 dir="auto" className={cn(TITLE, "break-words whitespace-pre-wrap")}>
        {target.title}
      </h2>
      {running && (
        <div data-status="wip" className="status-surface flex flex-col gap-2 rounded-md p-3">
          <div className="flex items-center gap-2 text-sm">
            <LiveGlyph className="text-status" />
            <span className="live-text font-medium">{PHASE_LABEL[running.phase] ?? running.phase}</span>
            <Elapsed since={running.since} className="ml-auto text-xs" />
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
        <p dir="auto" className={cn(BODY, "break-words whitespace-pre-wrap")}>
          {target.body}
        </p>
      )}
      <Notes notes={target.notes} />
      {ratingKey && onRate && <RatingFields rating={ratings?.[ratingKey]} onRate={(patch) => onRate(ratingKey, patch)} />}
      {(target.type || setting) && (
        <Properties>
          {target.type && (
            <Property id="prop-type" label="Type">
              <span className="inline-flex items-center gap-1">
                <TypeIcon type={target.type} />
                {typeLabel(target.type)}
              </span>
            </Property>
          )}
          {setting && (
            <>
              <Property id="prop-model" label="Model">
                {capital(setting.model)}
              </Property>
              <Property id="prop-effort" label="Effort">
                {capital(setting.effort)}
              </Property>
            </>
          )}
        </Properties>
      )}
    </Shell>
  );
}

/** The score, an optional note and one optional tag of a Done item. Each change is saved at once. */
function RatingFields({ rating, onRate }: { rating?: Rating; onRate: (patch: RatingPatch) => void }) {
  const [note, setNote] = useState(rating?.note ?? "");
  return (
    <div className="flex flex-col gap-2">
      <Properties>
        <Property id="prop-rating" label="Rating">
          <RatingScale value={rating?.score} onChange={(score) => onRate({ score })} />
        </Property>
        <Property id="prop-tag" label="Tag">
          <OptionSelect
            quiet
            id="prop-tag"
            labelledBy="prop-tag-label"
            label="Tag"
            value={rating?.tag ?? ""}
            options={["", ...RATING_TAGS]}
            format={(t) => t || "No tag"}
            onChange={(tag) => onRate({ tag })}
          />
        </Property>
      </Properties>
      <Textarea
        dir="auto"
        aria-label="Rating note"
        placeholder="Add a note"
        rows={2}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        onBlur={() => note.trim() !== (rating?.note ?? "") && onRate({ note: note.trim() })}
      />
    </div>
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
            Add to Inbox
          </Button>
        </>
      }
      extra={<DiscardDialog open={discard} onOpenChange={setDiscard} title="Discard this item?" description="What you typed will be lost." onDiscard={onClose} />}
    >
      <TitleField value={title} onChange={setTitle} onEnter={add} />
      <BodyField value={body} onChange={setBody} />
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
  const titleRef = useRef<HTMLTextAreaElement>(null);

  const settingChanged = model !== initial.model || effort !== initial.effort;
  const dirty =
    title !== card.text || (withBody && body.trim() !== card.body.trim()) || type !== (card.type ?? "") || group !== card.group || settingChanged;

  const close = () => (dirty ? setDiscard(true) : onClose());
  guard.current = close;
  const edit = () => ({ title, body, type: card.id ? type : undefined, group: column === "open" && groups.length ? group : undefined });
  const save = async () => {
    if (!title.trim() || saving) return;
    if (!dirty) return onClose();
    setSaving(true);
    try {
      if (await onSave(card, edit(), withBody, settingChanged ? { model, effort } : null)) onClose();
    } finally {
      setSaving(false);
    }
  };
  const send = async () => {
    if (!card.id || !onAnswer || !answer.trim() || sending) return;
    setSending(true);
    try {
      // Edits made beside the answer (a stronger model, say) are saved with it.
      if (dirty && !(await onSave(card, edit(), withBody, settingChanged ? { model, effort } : null))) return setSending(false);
      await onAnswer(card.id, answer.trim());
      onClose();
    } catch {
      setSending(false);
    }
  };
  const place = order?.[card.key];

  return (
    <Shell
      status={column}
      columnName={columnTitle(column)}
      lead={
        <>
          <ItemId id={card.id} />
          {place && <span className="text-xs text-muted-foreground">{place === 1 ? "Runs next" : `Runs ${ordinal(place)}`}</span>}
        </>
      }
      title={card.id ?? "Edit card"}
      meta={<Dates created={created[cardKey(card)]} updated={updated?.[cardKey(card)]} />}
      onClose={close}
      initialFocus={target.focusAnswer ? answerRef : titleRef}
      onKeyDown={saveKey(save)}
      start={
        <>
          <DeleteButton onClick={() => onDelete(card)} />
          {column === "inbox" && onTriage && (
            <Button
              variant="ghost"
              disabled={!title.trim() || saving}
              title={dirty ? "Saves your edits, then asks Claude for an ID, type and group" : "Asks Claude for an ID, type and group"}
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
        <BodyField value={body} onChange={setBody} />
      ) : (
        <>
          <Notes notes={card.extra} asked />
          {card.id && onAnswer && (
            <InputGroup className="h-auto">
              <InputGroupTextarea
                ref={answerRef}
                dir="auto"
                aria-label="Answer"
                placeholder="Your answer"
                value={answer}
                onChange={(e) => setAnswer(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
                    e.preventDefault();
                    send();
                  }
                }}
                className="min-h-20 text-sm/6"
              />
              <InputGroupAddon align="block-end" className="justify-end">
                <InputGroupButton variant="default" disabled={!answer.trim() || sending} onClick={send}>
                  <Send />
                  Send answer
                </InputGroupButton>
              </InputGroupAddon>
            </InputGroup>
          )}
        </>
      )}
      {card.id && (
        <Properties>
          <TypeProperty type={type} onChange={setType} options={typeOptions(card.type ?? "")} />
          {column === "open" && groups.length > 0 && <GroupProperty group={group} groups={groups} onChange={setGroup} />}
          <SettingProperties model={model} effort={effort} onModel={setModel} onEffort={setEffort} />
        </Properties>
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
  const titleRef = useRef<HTMLTextAreaElement>(null);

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
      meta={<Dates created={created[cardKey(card)]} updated={updated?.[cardKey(card)]} />}
      onClose={onClose}
      onKeyDown={saveKey(accept)}
      lead={
        <>
          <span className="text-sm text-muted-foreground">Claude proposes</span>
          <div className="relative">
            <Input
              ref={idRef}
              size="sm"
              aria-label="ID"
              aria-invalid={error?.field === "id" ? true : undefined}
              aria-describedby={error?.field === "id" ? "proposal-id-error" : undefined}
              value={id}
              className="w-20 border-transparent bg-muted font-mono shadow-none"
              onChange={(e) => {
                setId(e.target.value);
                setTouched(true);
                setError(null);
              }}
            />
            {error?.field === "id" && (
              <p id="proposal-id-error" className="absolute top-full left-0 z-10 mt-1 text-xs whitespace-nowrap text-destructive">
                {error.message}
              </p>
            )}
          </div>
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
      {result.duplicateOf && (
        <p data-status="needs" className="rounded-md bg-status/10 px-3 py-2 text-sm">
          This may repeat {result.duplicateOf}. Delete it, or accept it as a new item.
        </p>
      )}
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
      <BodyField value={body} onChange={setBody} />
      <Properties>
        <TypeProperty type={type} onChange={setType} options={TYPES} />
        {groups.length > 0 && (
          <GroupProperty
            group={group}
            groups={groups}
            onChange={(g) => {
              setGroup(g);
              if (!touched) setId(suggest(g));
              setError(null);
            }}
          />
        )}
        <SettingProperties model={model} effort={effort} onModel={setModel} onEffort={setEffort} />
      </Properties>
    </Shell>
  );
}
