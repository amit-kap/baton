import { useEffect, useState, type ReactNode } from "react";
import { FolderClosed, FolderSearch, Gauge, History, Monitor, Moon, Play, SlidersHorizontal, Sun, type LucideIcon } from "lucide-react";
import { Button } from "@amit-kap/glaze/components/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@amit-kap/glaze/components/dialog";
import { toast } from "@amit-kap/glaze/components/toast";
import { NumberField } from "@amit-kap/glaze/components/number-field";
import { SegmentedControl } from "@amit-kap/glaze/components/segmented-control";
import { useTheme, type Mode } from "@amit-kap/glaze/theme";
import { cn } from "@amit-kap/glaze/lib/utils";
import { hiddenProjects, projectsRoot, rebuildHistory, restoreProject, revealPath, runnerSetConfig, type Config, type HiddenProject, type HistorySummary } from "../lib/api";
import { errorToast } from "../lib/notify";

declare const __BUILD__: string;
declare const __VERSION__: string;

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  config: Config;
  /** Called after a hidden project was restored, so the caller reloads the list. */
  onProjectsChanged: () => void;
}

const THEMES: { value: Mode; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
];

type SectionId = "general" | "runner" | "usage" | "projects";

/** The sections, in the order of the list on the left. A new setting goes into one of them; a new area gets its own. */
const SECTIONS: { id: SectionId; label: string; icon: LucideIcon; about: string }[] = [
  { id: "general", label: "General", icon: SlidersHorizontal, about: "How Baton looks, and which build this is." },
  { id: "runner", label: "Runner", icon: Play, about: "How much work Baton does at the same time." },
  { id: "usage", label: "Usage limits", icon: Gauge, about: "Baton reads your Claude plan usage and stops starting items before a limit is reached. Items already running always finish." },
  { id: "projects", label: "Projects", icon: FolderClosed, about: "Where Baton finds projects, and the ones you removed from the sidebar." },
];

/** One setting: its name and what it does on the left, its control on the right. */
function Setting({ label, about, children }: { label: string; about: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-8 py-4">
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-sm font-medium">{label}</span>
        <p className="text-sm text-muted-foreground">{about}</p>
      </div>
      {children && <div className="shrink-0">{children}</div>}
    </div>
  );
}

/** "3 runs, 2 questions and 1 answer added", or "Nothing to add". */
function historyMessage({ runs, asks, resolved }: HistorySummary): string {
  const part = (n: number, one: string, many: string) => (n === 0 ? [] : [`${n} ${n === 1 ? one : many}`]);
  const parts = [...part(runs, "run", "runs"), ...part(asks, "question", "questions"), ...part(resolved, "answer", "answers")];
  if (parts.length === 0) return "Nothing to add";
  const last = parts.pop()!;
  return `${parts.length ? `${parts.join(", ")} and ` : ""}${last} added`;
}

type HoldField = "fiveHourHold" | "weeklyHold";

function Hold({ label, field, config }: { label: string; field: HoldField; config: Config }) {
  const [value, setValue] = useState<number | null>(config[field]);
  useEffect(() => setValue(config[field]), [config, field]);
  return (
    <NumberField
      className="w-24"
      unit="%"
      min={50}
      max={100}
      step={1}
      aria-label={label}
      value={value}
      onValueChange={(v) => setValue(v)}
      onValueCommitted={(v) => {
        if (v === null) return setValue(config[field]);
        if (v === config[field]) return;
        runnerSetConfig({ ...config, [field]: v }).catch((e) => errorToast("Could not save the setting", e));
      }}
    />
  );
}

/** App settings, in sections. Every change applies at once. */
export function SettingsDialog({ open, onOpenChange, config, onProjectsChanged }: Props) {
  const { mode, setMode } = useTheme();
  const [section, setSection] = useState<SectionId>("general");
  const [hidden, setHidden] = useState<HiddenProject[]>([]);
  const [root, setRoot] = useState<string | null>(null);
  const [rebuilding, setRebuilding] = useState(false);

  const loadHidden = () => hiddenProjects().then(setHidden, (e) => console.error("hidden projects", e));
  useEffect(() => {
    if (!open) return;
    loadHidden();
    projectsRoot().then(setRoot, (e) => console.error("projects root", e));
  }, [open]);

  const restore = async (path: string) => {
    try {
      await restoreProject(path);
      await loadHidden();
      onProjectsChanged();
    } catch (e) {
      errorToast("Could not restore the project", e);
    }
  };
  const rebuild = async () => {
    setRebuilding(true);
    try {
      toast.add({ title: "History rebuilt", description: historyMessage(await rebuildHistory()) });
    } catch (e) {
      errorToast("Could not rebuild history", e);
    } finally {
      setRebuilding(false);
    }
  };
  const save = (change: Partial<Config>) => runnerSetConfig({ ...config, ...change }).catch((e) => errorToast("Could not save the setting", e));
  const current = SECTIONS.find((s) => s.id === section)!;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[min(32rem,85vh)] gap-0 overflow-hidden p-0 sm:max-w-3xl">
        <nav aria-label="Settings sections" className="flex w-48 shrink-0 flex-col gap-1 border-r border-border bg-sidebar p-2">
          <DialogTitle className="flex h-10 items-center px-2 text-sm font-semibold">Settings</DialogTitle>
          {SECTIONS.map(({ id, label, icon: Icon }) => (
            <Button
              key={id}
              variant="ghost"
              size="sm"
              aria-current={id === section ? "page" : undefined}
              className={cn("w-full justify-start", id === section ? "bg-muted text-foreground" : "text-muted-foreground")}
              onClick={() => setSection(id)}
            >
              <Icon />
              {label}
            </Button>
          ))}
        </nav>
        <section aria-label={current.label} className="min-w-0 flex-1 overflow-y-auto p-6">
          <h2 className="text-base font-semibold">{current.label}</h2>
          <DialogDescription className="mt-1 max-w-prose">{current.about}</DialogDescription>
          <div className="mt-2 flex flex-col divide-y divide-border">
            {section === "general" && (
              <>
                <Setting label="Theme" about="Light, dark, or the same as your Mac.">
                  <SegmentedControl
                    label="Theme"
                    size="default"
                    value={mode}
                    onValueChange={setMode}
                    options={THEMES.map(({ value, label, icon: Icon }) => ({
                      value,
                      label: (
                        <>
                          <Icon />
                          {label}
                        </>
                      ),
                    }))}
                  />
                </Setting>
                <Setting label="Version" about="The build number counts the commits on Baton's main branch.">
                  <span className="font-mono text-sm text-muted-foreground">Baton {__VERSION__} (build {__BUILD__})</span>
                </Setting>
              </>
            )}
            {section === "runner" && (
              <>
                <Setting label="Projects at once" about="How many projects Baton works on at the same time. When every slot is taken, the next project waits for one to finish.">
                  <SegmentedControl
                    label="Projects at once"
                    size="default"
                    value={String(config.maxParallel)}
                    onValueChange={(v) => save({ maxParallel: Number(v) })}
                    options={["1", "2", "3", "4"].map((n) => ({ value: n, label: n }))}
                  />
                </Setting>
                <h3 className="pt-6 pb-2 text-xs font-medium text-muted-foreground">Set for each project</h3>
                <Setting
                  label="Items at once"
                  about="Set for each project, in the top bar of its board: 1, 2 or 3 items of that project run side by side. A project takes one slot however many items it runs."
                />
                <Setting label="Model and effort" about="Each project has its own default, in the top bar of its board. An item can override it from its menu or its dialog." />
                <Setting
                  label="Run history"
                  about="Rebuild the run and Needs input logs from past run folders and each project's backlog history. Safe to run again: it only adds what is missing."
                >
                  <Button variant="outline" size="sm" disabled={rebuilding} onClick={rebuild}>
                    <History />
                    {rebuilding ? "Rebuilding…" : "Rebuild history"}
                  </Button>
                </Setting>
              </>
            )}
            {section === "usage" && (
              <>
                <Setting label="Hold at 5-hour usage" about="When the 5-hour window reaches this level, new items wait. They start again after the window resets.">
                  <Hold label="Hold at 5-hour usage" field="fiveHourHold" config={config} />
                </Setting>
                <Setting label="Hold at weekly usage" about="The same for the weekly window. The tick on each bar in the status bar marks its level.">
                  <Hold label="Hold at weekly usage" field="weeklyHold" config={config} />
                </Setting>
              </>
            )}
            {section === "projects" && (
              <>
                <Setting
                  label="Projects folder"
                  about={
                    <>
                      Every folder in it that has a <code className="font-mono text-xs">backlog.md</code> is listed. Add a folder from anywhere else with + in the sidebar.
                      {root && (
                        <span dir="ltr" title={root} className="mt-1 block truncate font-mono text-xs">
                          {root}
                        </span>
                      )}
                    </>
                  }
                >
                  <Button variant="outline" size="sm" disabled={!root} onClick={() => root && revealPath(root).catch((e) => errorToast("Could not show the folder", e))}>
                    <FolderSearch />
                    Reveal in Finder
                  </Button>
                </Setting>
                <div className="flex flex-col gap-2 py-4">
                  <div className="flex flex-col gap-1">
                    <span className="text-sm font-medium">Hidden projects</span>
                    <p className="text-sm text-muted-foreground">Projects you removed from the sidebar. Their files were never touched; restore one to list it again.</p>
                  </div>
                  {hidden.length === 0 ? (
                    <p className="rounded-md bg-muted/50 px-3 py-2 text-sm text-muted-foreground">No hidden projects</p>
                  ) : (
                    <ul className="flex flex-col divide-y divide-border rounded-md bg-muted/50">
                      {hidden.map((p) => (
                        <li key={p.path} className="flex items-center justify-between gap-4 px-3 py-2">
                          <span className="flex min-w-0 flex-col">
                            <span dir="auto" className="truncate text-left text-sm font-medium">
                              {p.name}
                            </span>
                            <span dir="ltr" title={p.path} className="truncate font-mono text-xs text-muted-foreground">
                              {p.path}
                            </span>
                          </span>
                          <Button variant="outline" size="sm" className="shrink-0" onClick={() => restore(p.path)}>
                            Restore
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </>
            )}
          </div>
        </section>
      </DialogContent>
    </Dialog>
  );
}
