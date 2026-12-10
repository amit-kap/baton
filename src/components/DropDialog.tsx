import { useState } from "react";
import { Button } from "@amit-kap/glaze/components/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@amit-kap/glaze/components/dialog";
import { Textarea } from "@amit-kap/glaze/components/textarea";

interface Props {
  /** The item being dropped, as `T15 Short title`; null keeps the dialog closed. */
  item: { id: string; title: string } | null;
  onClose: () => void;
  /** The reason goes into changelog.md as the `dropped` line. */
  onDrop: (id: string, reason: string) => void;
}

/** Asks why an item is dropped: the item leaves the backlog and the reason is written in the changelog. */
export function DropDialog({ item, onClose, onDrop }: Props) {
  return (
    <Dialog open={!!item} onOpenChange={(open) => !open && onClose()}>
      {item && <Body item={item} onClose={onClose} onDrop={onDrop} />}
    </Dialog>
  );
}

function Body({ item, onClose, onDrop }: { item: { id: string; title: string }; onClose: () => void; onDrop: Props["onDrop"] }) {
  const [reason, setReason] = useState("");
  const ok = reason.trim().length > 0;
  const drop = () => {
    if (!ok) return;
    onDrop(item.id, reason.trim());
    onClose();
  };
  return (
    <DialogContent showCloseButton={false} className="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>
          Drop {item.id}
          <span className="ml-2 font-normal text-muted-foreground">{item.title}</span>
        </DialogTitle>
      </DialogHeader>
      <Textarea
        autoFocus
        dir="auto"
        aria-label="Why"
        placeholder="Why"
        rows={3}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            drop();
          }
        }}
      />
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="destructive" disabled={!ok} onClick={drop}>
          Drop
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
