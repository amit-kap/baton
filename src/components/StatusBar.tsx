import { useState } from "react";
import { Monitor, Moon, RefreshCw, Settings, Sun } from "lucide-react";
import { useTheme, type Mode as ThemeMode } from "@amit-kap/glaze/theme";
import { Button } from "@amit-kap/glaze/components/button";
import { SegmentedControl } from "@amit-kap/glaze/components/segmented-control";
import { Tooltip, TooltipContent, TooltipTrigger } from "@amit-kap/glaze/components/tooltip";
import { cn } from "@amit-kap/glaze/lib/utils";
import { runnerRefreshUsage, type Config, type Usage, type Window } from "../lib/api";
import { errorToast } from "../lib/notify";
import { clock, nowSeconds } from "../lib/time";
import { Donut } from "./ui/Donut";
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

/** Near the level where Baton stops starting work: within 15 points of it. */
const NEAR = 15;

function Meter({ name, w, hold }: { name: string; w: Window; hold: number }) {
  const known = w.pct !== null && (w.resetsAt === null || w.resetsAt > nowSeconds());
  const pct = known ? Math.round(w.pct!) : null;
  const level = pct === null ? "unknown" : pct >= hold ? "hold" : pct >= hold - NEAR ? "near" : "ok";
  const resets = known && w.resetsAt ? clock(w.resetsAt) : null;
  return (
    <Tooltip>
      <TooltipTrigger
        render={<span />}
        data-status={level === "hold" ? "error" : level === "near" ? "needs" : undefined}
        className="flex items-center gap-2 whitespace-nowrap outline-none"
        tabIndex={0}
        aria-label={`${name} usage ${pct === null ? "unknown" : `${pct}%`}`}
      >
        <Donut value={pct} mark={hold} size={16} className={level === "ok" || level === "unknown" ? "text-foreground" : "text-status"} />
        <span className="text-muted-foreground">{name}</span>
        <span className={cn("font-medium tabular-nums", level === "hold" || level === "near" ? "text-status" : "text-foreground")}>
          {pct === null ? "unknown" : `${pct}%`}
        </span>
        {level === "hold" && <span className="font-medium text-status">holding</span>}
        {resets && <span className="text-muted-foreground tabular-nums @max-5xl:hidden">resets {resets}</span>}
      </TooltipTrigger>
      <TooltipContent side="top">
        {pct === null ? `${name} usage is not known yet` : `${resets ? `Resets ${resets} · ` : ""}Baton holds new work at ${hold}%`}
      </TooltipContent>
    </Tooltip>
  );
}

const THEMES: { value: ThemeMode; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
];

/** The strip along the window's bottom: plan usage, what is going on across projects, theme and settings. */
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
            <TooltipContent side="top">{usage.asOf ? `As of ${clock(usage.asOf)}${usage.source ? `, from ${usage.source}` : ""}` : "No usage seen yet"}</TooltipContent>
          </Tooltip>
        </div>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {running > 0 && (
          <button type="button" data-status="wip" onClick={onShowRunning} className="flex h-6 items-center gap-2 rounded-sm px-2 text-status outline-none transition-colors duration-(--duration-fast) hover:bg-status/10 focus-visible:ring-2 focus-visible:ring-ring">
            <LiveGlyph />
            <span className="font-medium tabular-nums">{running} running</span>
          </button>
        )}
        {needsYou > 0 && (
          <button type="button" data-status="needs" onClick={onShowNeedsYou} className="flex h-6 items-center gap-2 rounded-sm px-2 text-status outline-none transition-colors duration-(--duration-fast) hover:bg-status/10 focus-visible:ring-2 focus-visible:ring-ring">
            <span aria-hidden className="size-2 rounded-full bg-status" />
            <span className="font-medium tabular-nums">
              {needsYou} {needsYou === 1 ? "needs" : "need"} you
            </span>
          </button>
        )}
        <SegmentedControl
          label="Theme"
          size="sm"
          value={mode}
          onValueChange={setMode}
          options={THEMES.map(({ value, label, icon: Icon }) => ({
            value,
            label: (
              <span role="img" aria-label={label} title={label} className="inline-flex">
                <Icon size={12} aria-hidden />
              </span>
            ),
          }))}
        />
        <Button variant="ghost" size="icon-sm" aria-label="Settings" className="text-muted-foreground" onClick={onSettings}>
          <Settings />
        </Button>
        <span className="text-muted-foreground tabular-nums @max-3xl:hidden">build {__BUILD__}</span>
      </div>
    </footer>
  );
}
