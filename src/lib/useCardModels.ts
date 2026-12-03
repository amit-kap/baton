import { useCallback, useEffect, useState } from "react";
import { cardModels, onRunnerChanged } from "./api";
import type { CardSettings } from "./backlog";

/** The stored model and effort of every card in one project, refreshed when they change. */
export function useCardModels(dir: string | null): CardSettings {
  const [settings, setSettings] = useState<CardSettings>({});

  const load = useCallback(async () => {
    if (!dir) return setSettings({});
    try {
      const next = await cardModels(dir);
      setSettings((cur) => (JSON.stringify(cur) === JSON.stringify(next) ? cur : next));
    } catch (e) {
      console.error("card models", e);
    }
  }, [dir]);

  useEffect(() => {
    setSettings({});
    load();
    const unlisten = onRunnerChanged(() => load());
    return () => {
      unlisten.then((f) => f());
    };
  }, [load]);

  return settings;
}
