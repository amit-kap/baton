import { useState } from "react";
import { Check, Trash2, X } from "lucide-react";
import { Button } from "@amit-kap/glaze/components/button";
import { Input } from "@amit-kap/glaze/components/input";
import { NativeSelect, NativeSelectOption } from "@amit-kap/glaze/components/native-select";
import { Textarea } from "@amit-kap/glaze/components/textarea";
import { TYPES, groupLetter, idInUse, isId, nextId, type Board, type Triaged, type TriageResult } from "../lib/backlog";

interface Props {
  board: Board;
  backlog: string;
  changelog: string | null;
  result: TriageResult;
  onAccept: (t: Triaged) => void;
  onCancel: () => void;
  onDelete: () => void;
}

/** The model's proposal for an Inbox card, editable before it is written. */
export function TriageProposal({ board, backlog, changelog, result, onAccept, onCancel, onDelete }: Props) {
  const groups = board.sections.find((s) => s.column === "open")?.groups.map((g) => g.title) ?? [];
  const suggest = (group: string | null) =>
    nextId(backlog, changelog, groupLetter(board, group) ?? result.letter);
  const [group, setGroup] = useState<string | null>(result.group);
  const [id, setId] = useState(() => suggest(result.group));
  const [touched, setTouched] = useState(false);
  const [type, setType] = useState(result.type);
  const [text, setText] = useState(result.text);
  const [body, setBody] = useState(result.body);
  const [error, setError] = useState<string | null>(null);

  const accept = () => {
    const wanted = id.trim();
    if (!isId(wanted)) return setError("Use an ID like U22");
    if (idInUse(backlog, changelog, wanted)) return setError(`${wanted} is already used`);
    if (!text.trim()) return setError("Write a title");
    onAccept({ id: wanted, type, group, text, body });
  };

  return (
    <div
      className="flex flex-col gap-2"
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") onCancel();
      }}
    >
      <div className="flex flex-col gap-2">
        <Input
          size="sm"
          value={id}
          aria-label="ID"
          className="font-mono"
          onChange={(e) => {
            setId(e.target.value);
            setTouched(true);
            setError(null);
          }}
        />
        <NativeSelect size="sm" aria-label="Type" value={type} onChange={(e) => setType(e.target.value)} className="w-full">
          {TYPES.map((t) => (
            <NativeSelectOption key={t} value={t}>
              {t}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>
      {groups.length > 0 && (
        <NativeSelect
          size="sm"
          aria-label="Group"
          value={group ?? ""}
          onChange={(e) => {
            setGroup(e.target.value);
            if (!touched) setId(suggest(e.target.value));
            setError(null);
          }}
        >
          {groups.map((g) => (
            <NativeSelectOption key={g} value={g}>
              {g}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      )}
      <Input
        size="sm"
        value={text}
        aria-label="Title"
        placeholder="Title"
        className="font-medium"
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
      <Textarea
        value={body}
        aria-label="Body"
        placeholder="Body"
        className="min-h-20 text-sm"
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            accept();
          }
        }}
      />
      {error && <p className="text-xs text-destructive">{error}</p>}
      {result.duplicateOf && <p className="text-xs text-muted-foreground">Duplicate of {result.duplicateOf}?</p>}
      <div className="flex flex-wrap justify-end gap-2">
        {result.duplicateOf && (
          <Button size="sm" variant="ghost" onClick={onDelete}>
            <Trash2 />
            Delete
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={onCancel}>
          <X />
          Cancel
        </Button>
        <Button size="sm" onClick={accept}>
          <Check />
          Accept
        </Button>
      </div>
    </div>
  );
}
