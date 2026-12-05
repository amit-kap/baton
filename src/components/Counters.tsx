import type { LucideIcon } from "lucide-react";
import { Button } from "@amit-kap/glaze/components/button";
import { Spinner } from "@amit-kap/glaze/components/spinner";
import { cn } from "@amit-kap/glaze/lib/utils";
import { LiveGlyph } from "./ui/LiveGlyph";

export interface Counter {
  key: string;
  /** Which board state it counts; sets its hue. */
  status: "inbox" | "open" | "wip" | "done" | "needs";
  icon: LucideIcon;
  label: string;
  value: number;
  /** A few words beside the number. */
  sub?: string;
  /** Something is running now. */
  live?: boolean;
  /** What to do about it; shown only when the count is above zero. */
  action?: { label: string; onClick: () => void; busy?: boolean };
}

/** The row above the board: what is going on in this project, and what it wants from Amit. */
export function Counters({ items }: { items: Counter[] }) {
  return (
    <div className="@container shrink-0 px-4">
      <div className="grid grid-cols-3 gap-2 @3xl:grid-cols-6">
      {items.map((c) => (
        <div key={c.key} data-status={c.status} className="status-surface flex min-w-0 flex-col gap-1 rounded-lg px-3 py-2">
          <div className="flex h-4 items-center gap-2 text-xs text-foreground/70">
            {c.live ? <LiveGlyph className="text-status" /> : <c.icon size={12} aria-hidden className="shrink-0 text-status" />}
            <span className="truncate">{c.label}</span>
          </div>
          <div className="flex h-6 items-center gap-2">
            <span className={cn("text-lg/6 font-semibold tabular-nums", c.value === 0 && "text-foreground/70")}>{c.value}</span>
            {c.sub && (
              <span title={c.sub} className={cn("min-w-0 truncate text-xs text-foreground/70", c.live && "live-text")}>
                {c.sub}
              </span>
            )}
            {c.action && c.value > 0 && (
              <Button variant="outline" size="sm" className="ml-auto shrink-0" disabled={c.action.busy} onClick={c.action.onClick}>
                {c.action.busy && <Spinner className="size-3" />}
                {c.action.label}
              </Button>
            )}
          </div>
        </div>
      ))}
      </div>
    </div>
  );
}
