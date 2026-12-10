import { useState } from "react";
import { Monitor, Moon, RefreshCw, Settings, Sun } from "lucide-react";
import { useTheme, type Mode as ThemeMode } from "@amit-kap/glaze/theme";
import { Button } from "@amit-kap/glaze/components/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@amit-kap/glaze/components/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@amit-kap/glaze/components/dropdown-menu";
import { Progress } from "@amit-kap/glaze/components/progress";
import { Tooltip, TooltipContent, TooltipTrigger } from "@amit-kap/glaze/components/tooltip";
import { cn } from "@amit-kap/glaze/lib/utils";
import { runnerRefreshUsage, type Config, type Usage, type Window } from "../lib/api";
import { errorToast } from "../lib/notify";
import { nextAsk, ratingKeyFor, type PendingRating, type RatingPatch, type Ratings } from "../lib/ratings";
import { clock, nowSeconds } from "../lib/time";
import { StatusLabel, type Status } from "./RunStatus";
import { RatingScale } from "./ui/RatingScale";

declare const __BUILD__: string;

interface Props {
  usage: Usage | null;
  config: Config | null;
  /** What the open project's runner says: its state, why it is blocked, or how its last run ended. */
  status: Status | null;
  /** The open project's ratings and the run to ask about next. */
  ratings?: Ratings;
  pending?: PendingRating | null;
  onRate?: (key: string, patch: RatingPatch | null) => void;
  onSettings: () => void;
}

/**
 * Asks once about a finished run: its rating, or Skip. Then, if it says it fixes an earlier
 * item, whether to lower that item's rating. Neutral: no hue, a low value is not an alarm.
 */
function RatePrompt({ ratings, pending, onRate }: { ratings: Ratings; pending: PendingRating | null; onRate: (key: string, patch: RatingPatch | null) => void }) {
  const ask = nextAsk(pending, ratings);
  if (!ask) return null;
  if (ask.kind === "rate") {
    return (
      <div role="group" aria-label={`Rate ${ask.item}`} className="mr-2 flex min-w-0 items-center gap-1">
        <span className="shrink-0 font-medium">
          Rate <span className="font-mono">{ask.item}</span>?
        </span>
        <RatingScale size="icon" value={null} onChange={(score) => score !== null && onRate(ask.item, { score })} />
        <Button variant="ghost" onClick={() => onRate(ask.item, { skipped: true })}>
          Skip
        </Button>
      </div>
    );
  }
  const offered = [...(ratings[ratingKeyFor(ratings, ask.item)]?.fixOffered ?? []), ask.old];
  const done = (lower: number | null) => {
    if (lower !== null) onRate(ask.old, { score: lower });
    onRate(ask.item, { fixOffered: offered });
  };
  return (
    <div role="group" aria-label={`${ask.item} fixes ${ask.old}`} className="mr-2 flex min-w-0 items-center gap-1">
      <span className="shrink-0 font-medium">
        <span className="font-mono">{ask.item}</span> fixes <span className="font-mono">{ask.old}</span>. Lower <span className="font-mono">{ask.old}</span>?
      </span>
      <RatingScale size="icon" value={null} scores={[1, 2]} onChange={(score) => score !== null && done(score)} />
      <Button variant="ghost" onClick={() => done(null)}>
        Keep
      </Button>
    </div>
  );
}

/**
 * One usage window: a bar with a tick where Baton holds, and the number.
 * The bar is plain data and stays neutral; only the word "holding" takes the waiting hue.
 */
function Meter({ name, w, hold }: { name: string; w: Window; hold: number }) {
  const known = w.pct !== null && (w.resetsAt === null || w.resetsAt > nowSeconds());
  const pct = known ? Math.round(w.pct!) : null;
  const holding = pct !== null && pct >= hold;
  const resets = known && w.resetsAt ? clock(w.resetsAt) : null;
  return (
    <Tooltip>
      <TooltipTrigger render={<span />} className="flex items-center gap-2 outline-none" tabIndex={0}>
        <span className="text-muted-foreground">{name}</span>
        <span className="relative w-16">
          <Progress
            aria-label={`${name} usage`}
            value={pct}
            className="[&_[data-slot=progress-indicator]]:bg-foreground/70 [&_[data-slot=progress-track]]:h-1 [&_[data-slot=progress-track]]:bg-foreground/15"
          />
          <span aria-hidden className="absolute top-1/2 h-2 w-px -translate-y-1/2 bg-foreground/60" style={{ left: `${hold}%` }} />
        </span>
        <span className="font-medium tabular-nums">{pct === null ? "unknown" : `${pct}%`}</span>
        {holding && (
          <span data-status="needs" className="font-medium text-status">
            holding
          </span>
        )}
        {resets && <span className="text-muted-foreground tabular-nums @max-5xl:hidden">resets {resets}</span>}
      </TooltipTrigger>
      <TooltipContent side="top">
        {pct === null ? `${name} usage is not known yet` : `${resets ? `Resets ${resets}. ` : ""}Baton starts no new item at ${hold}% (the tick).`}
      </TooltipContent>
    </Tooltip>
  );
}

const THEMES: { value: ThemeMode; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
];

/** The strip along the window's bottom: plan usage on the left; the open project's message, theme and settings on the right. */
export function StatusBar({ usage, config, status, ratings = {}, pending = null, onRate, onSettings }: Props) {
  const { mode, setMode } = useTheme();
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<string | null>(null);
  const refresh = async () => {
    setBusy(true);
    try {
      await runnerRefreshUsage();
    } catch (e) {
      errorToast("Could not refresh usage. Check that Claude Code is signed in.", e);
    } finally {
      setBusy(false);
    }
  };
  const ThemeIcon = THEMES.find((t) => t.value === mode)?.icon ?? Monitor;
  return (
    <footer className="@container flex h-8 shrink-0 items-center gap-4 border-t border-border bg-sidebar px-3 text-xs whitespace-nowrap">
      {usage && config && (
        <div className="flex min-w-0 items-center gap-4">
          <Meter name="5-hour" w={usage.fiveHour} hold={config.fiveHourHold} />
          <Meter name="Weekly" w={usage.sevenDay} hold={config.weeklyHold} />
          <Tooltip>
            <TooltipTrigger
              render={<Button variant="ghost" size="icon" aria-label="Refresh usage" disabled={busy} onClick={refresh} />}
              className="text-muted-foreground"
            >
              <RefreshCw className={cn(busy && "animate-spin")} />
            </TooltipTrigger>
            <TooltipContent side="top">{usage.asOf ? `Usage as of ${clock(usage.asOf)}${usage.source ? `, from ${usage.source}` : ""}. Click to refresh.` : "No usage seen yet. Click to refresh."}</TooltipContent>
          </Tooltip>
        </div>
      )}
      <div className="ml-auto flex min-w-0 items-center gap-1">
        {onRate && <RatePrompt ratings={ratings} pending={pending} onRate={onRate} />}
        {status?.report ? (
          <Button variant="ghost" size="sm" className="mr-2 h-6 min-w-0 px-1.5" onClick={() => setReport(status.report ?? null)}>
            <StatusLabel status={status} />
          </Button>
        ) : (
          status && <StatusLabel status={status} className="mr-2" />
        )}
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger render={<DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label="Theme" className="text-muted-foreground" />} />}>
              <ThemeIcon />
            </TooltipTrigger>
            <TooltipContent side="top">Theme</TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="end" side="top" className="min-w-36">
            <DropdownMenuRadioGroup value={mode} onValueChange={(v) => setMode(v as ThemeMode)}>
              {THEMES.map(({ value, label, icon: Icon }) => (
                <DropdownMenuRadioItem key={value} value={value}>
                  <Icon />
                  {label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <Tooltip>
          <TooltipTrigger render={<Button variant="ghost" size="icon" aria-label="Settings" className="text-muted-foreground" onClick={onSettings} />}>
            <Settings />
          </TooltipTrigger>
          <TooltipContent side="top">Settings</TooltipContent>
        </Tooltip>
        <span className="pl-1 text-muted-foreground tabular-nums @max-3xl:hidden">build {__BUILD__}</span>
      </div>
      <Dialog open={report !== null} onOpenChange={(open) => !open && setReport(null)}>
        <DialogContent className="max-h-[85vh] grid-rows-[auto_minmax(0,1fr)] sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Run report</DialogTitle>
          </DialogHeader>
          <pre className="min-h-0 overflow-y-auto font-mono text-xs whitespace-pre-wrap">{report}</pre>
        </DialogContent>
      </Dialog>
    </footer>
  );
}
