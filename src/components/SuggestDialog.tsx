import { useState } from "react";
import { Check } from "lucide-react";
import { Button } from "@amit-kap/glaze/components/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@amit-kap/glaze/components/dialog";
import type { Effort, Model } from "../lib/backlog";
import type { ModelChange } from "../lib/api";
import { ModelSelects } from "./ModelSelects";

export interface Suggestion {
  id: string;
  title: string;
  model: Model;
  effort: Effort;
}

export type Suggestions = Suggestion[];

interface Props {
  /** The proposals; null keeps the dialog closed. */
  items: Suggestions | null;
  onClose: () => void;
  onApply: (changes: ModelChange[]) => void;
}

/** The suggested model and effort for each card, editable before they are saved. */
export function SuggestDialog({ items, onClose, onApply }: Props) {
  return (
    <Dialog open={!!items} onOpenChange={(open) => !open && onClose()}>
      {items && <Body items={items} onClose={onClose} onApply={onApply} />}
    </Dialog>
  );
}

function Body({ items, onClose, onApply }: { items: Suggestions; onClose: () => void; onApply: (c: ModelChange[]) => void }) {
  const [rows, setRows] = useState(items);
  const patch = (id: string, p: Partial<Suggestion>) => setRows((r) => r.map((x) => (x.id === id ? { ...x, ...p } : x)));
  return (
    <DialogContent showCloseButton={false} className="max-h-[85vh] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-3xl">
      <DialogHeader>
        <DialogTitle>Suggest models</DialogTitle>
      </DialogHeader>
      <ul className="flex min-h-0 flex-col gap-2 overflow-y-auto">
        {rows.map((r) => (
          <li key={r.id} className="flex items-center gap-3">
            <span className="min-w-12 shrink-0 font-mono text-sm text-muted-foreground">{r.id}</span>
            <span dir="auto" title={r.title} className="min-w-0 flex-1 truncate text-sm">{r.title}</span>
            <ModelSelects className="shrink-0" model={r.model} effort={r.effort} onModel={(model) => patch(r.id, { model })} onEffort={(effort) => patch(r.id, { effort })} />
          </li>
        ))}
      </ul>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={() => onApply(rows.map((r) => ({ id: r.id, model: r.model, effort: r.effort })))}>
          <Check />
          Apply
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
