import { useEffect, useState, type ReactNode } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { Button } from "@amit-kap/glaze/components/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@amit-kap/glaze/components/dialog";
import { NumberField } from "@amit-kap/glaze/components/number-field";
import { SegmentedControl } from "@amit-kap/glaze/components/segmented-control";
import { useTheme, type Mode } from "@amit-kap/glaze/theme";
import { hiddenProjects, restoreProject, runnerSetConfig, type Config, type HiddenProject } from "../lib/api";
import { errorToast } from "../lib/notify";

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

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-8 items-center justify-between gap-4">
      <span className="text-sm">{label}</span>
      {children}
    </div>
  );
}

type HoldField = "fiveHourHold" | "weeklyHold";

function HoldRow({ label, field, config }: { label: string; field: HoldField; config: Config }) {
  const [value, setValue] = useState<number | null>(config[field]);
  useEffect(() => setValue(config[field]), [config, field]);
  return (
    <Row label={label}>
      <NumberField
        className="w-24"
        size="sm"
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
    </Row>
  );
}

/** App settings: theme, runner limits and hidden projects. Changes apply at once. */
export function SettingsDialog({ open, onOpenChange, config, onProjectsChanged }: Props) {
  const { mode, setMode } = useTheme();
  const [hidden, setHidden] = useState<HiddenProject[]>([]);

  const loadHidden = () => hiddenProjects().then(setHidden, (e) => console.error("hidden projects", e));
  useEffect(() => {
    if (open) loadHidden();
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

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Settings</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-6">
          <Section title="Appearance">
            <Row label="Theme">
              <SegmentedControl
                label="Theme"
                size="sm"
                value={mode}
                onValueChange={setMode}
                options={THEMES.map(({ value, label, icon: Icon }) => ({
                  value,
                  label: (
                    <>
                      <Icon size={14} />
                      {label}
                    </>
                  ),
                }))}
              />
            </Row>
          </Section>
          <Section title="Runner">
            <Row label="Projects at once">
              <SegmentedControl
                label="Projects at once"
                size="sm"
                value={String(config.maxParallel)}
                onValueChange={(v) =>
                  runnerSetConfig({ ...config, maxParallel: Number(v) }).catch((e) => errorToast("Could not save the setting", e))
                }
                options={["1", "2", "3", "4"].map((n) => ({ value: n, label: n }))}
              />
            </Row>
            <HoldRow label="Hold at 5-hour usage" field="fiveHourHold" config={config} />
            <HoldRow label="Hold at weekly usage" field="weeklyHold" config={config} />
          </Section>
          <Section title="Hidden projects">
            {hidden.length === 0 ? (
              <p className="text-sm text-muted-foreground">None</p>
            ) : (
              hidden.map((p) => (
                <div key={p.path} className="flex min-h-8 items-center justify-between gap-4">
                  <span dir="auto" title={p.path} className="min-w-0 truncate text-sm">
                    {p.name}
                  </span>
                  <Button variant="outline" size="sm" className="shrink-0" onClick={() => restore(p.path)}>
                    Restore
                  </Button>
                </div>
              ))
            )}
          </Section>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
