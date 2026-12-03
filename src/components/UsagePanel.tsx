import { Progress } from "@amit-kap/glaze/components/progress";
import { NativeSelect, NativeSelectOption } from "@amit-kap/glaze/components/native-select";
import { runnerSetConfig, type Config, type Usage, type Window } from "../lib/api";

const time = (unix: number) => new Date(unix * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function Bar({ name, w }: { name: string; w: Window }) {
  const now = Date.now() / 1000;
  const known = w.pct !== null && (w.resetsAt === null || w.resetsAt > now);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex text-xs">
        <span className="text-muted-foreground">{name}</span>
        <span className="ml-auto text-muted-foreground tabular-nums">
          {known ? `${Math.round(w.pct!)}%` : "unknown"}
          {known && w.resetsAt ? ` · resets ${time(w.resetsAt)}` : ""}
        </span>
      </div>
      <Progress value={known ? w.pct : 0} aria-label={`${name} usage`} />
    </div>
  );
}

/** Plan usage, never guessed, and how many projects may run at once. */
export function UsagePanel({ usage, config }: { usage: Usage; config: Config }) {
  return (
    <div className="flex flex-col gap-3 border-t border-border p-3">
      <Bar name="5-hour" w={usage.fiveHour} />
      <Bar name="Weekly" w={usage.sevenDay} />
      <span className="text-xs text-muted-foreground">
        {usage.asOf ? `As of ${time(usage.asOf)} · ${usage.source}` : "No usage seen yet"}
      </span>
      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        <span>At once</span>
        <NativeSelect
          size="sm"
          className="ml-auto w-16"
          value={String(config.maxParallel)}
          onChange={(e) => runnerSetConfig({ ...config, maxParallel: Number(e.target.value) })}
        >
          {[1, 2, 3, 4].map((n) => (
            <NativeSelectOption key={n} value={n}>
              {n}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </label>
    </div>
  );
}
