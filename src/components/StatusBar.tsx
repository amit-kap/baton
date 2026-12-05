import { useState } from "react";
import { Monitor, Moon, RefreshCw, Settings, Sun } from "lucide-react";
import { useTheme, type Mode as ThemeMode } from "@amit-kap/glaze/theme";
import { Button } from "@amit-kap/glaze/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@amit-kap/glaze/components/dropdown-menu";
import { Progress } from "@amit-kap/glaze/components/progress";
import { Tooltip, TooltipContent, TooltipTrigger } from "@amit-kap/glaze/components/tooltip";
import { cn } from "@amit-kap/glaze/lib/utils";
import { runnerRefreshUsage, type Config, type Usage, type Window } from "../lib/api";
import { errorToast } from "../lib/notify";
import { clock, nowSeconds } from "../lib/time";
import { LiveGlyph } from "./ui/LiveGlyph";

declare const __BUILD__: string;

interface Props {
  usage: Usage | null;
  config: Config | null;
  /** Projects working now, and projects waiting for Amit. */
  running: number;
  needsYou: number;
  /** Jump to the first running project, or the first that needs Amit. */
  onShowRunning?: () => void;
  onShowNeedsYou?: () => void;
  onSettings: () => void;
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

const JUMP = "flex h-6 items-center gap-2 rounded-sm px-2 text-status outline-none transition-colors duration-(--duration-fast) hover:bg-status/10 focus-visible:ring-2 focus-visible:ring-ring";

/** The strip along the window's bottom: plan usage on the left; what is going on across projects, theme and settings on the right. */
export function StatusBar({ usage, config, running, needsYou, onShowRunning, onShowNeedsYou, onSettings }: Props) {
  const { mode, setMode } = useTheme();
  const [busy, setBusy] = useState(false);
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
              render={<Button variant="ghost" size="icon-sm" aria-label="Refresh usage" disabled={busy} onClick={refresh} />}
              className="text-muted-foreground"
            >
              <RefreshCw className={cn(busy && "animate-spin")} />
            </TooltipTrigger>
            <TooltipContent side="top">{usage.asOf ? `Usage as of ${clock(usage.asOf)}${usage.source ? `, from ${usage.source}` : ""}. Click to refresh.` : "No usage seen yet. Click to refresh."}</TooltipContent>
          </Tooltip>
        </div>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-1">
        {running > 0 && (
          <button type="button" data-status="wip" onClick={onShowRunning} className={JUMP}>
            <LiveGlyph />
            <span className="font-medium tabular-nums">{running} running</span>
          </button>
        )}
        {needsYou > 0 && (
          <button type="button" data-status="needs" onClick={onShowNeedsYou} className={JUMP}>
            <span aria-hidden className="size-2 rounded-full bg-status" />
            <span className="font-medium tabular-nums">
              {needsYou} {needsYou === 1 ? "needs" : "need"} you
            </span>
          </button>
        )}
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger render={<DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Theme" className="text-muted-foreground" />} />}>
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
          <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Settings" className="text-muted-foreground" onClick={onSettings} />}>
            <Settings />
          </TooltipTrigger>
          <TooltipContent side="top">Settings</TooltipContent>
        </Tooltip>
        <span className="pl-1 text-muted-foreground tabular-nums @max-3xl:hidden">build {__BUILD__}</span>
      </div>
    </footer>
  );
}
