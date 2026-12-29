import type { MainEntry } from "@plaios/core/domain";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import { requestJson } from "../../shared/api.js";
import type { RuntimeComponentDto } from "../../shared/types.js";
import { appsFor, type App } from "./apps-model.js";

const PIN_KEY = "plaios.main.pins.v1";

export interface Apps {
  list: App[];
  find(instanceId: string): App | undefined;
  togglePin(instanceId: string): void;
}

/** Icons come from the plugins’ own summaries, which change rarely. */
export function useMainEntries() {
  return useQuery({
    queryKey: ["main"],
    queryFn: ({ signal }) => requestJson<MainEntry[]>("/api/main", { signal }),
    staleTime: 60_000,
    retry: 1,
  });
}

export function useApps(components: readonly RuntimeComponentDto[]): Apps {
  const { data } = useMainEntries();
  const [pins, setPins] = useState(readPins);
  const list = useMemo(() => appsFor(components, data ?? [], pins), [components, data, pins]);

  const togglePin = (instanceId: string) => {
    const next = pins.includes(instanceId) ? pins.filter((item) => item !== instanceId) : [...pins, instanceId];
    setPins(next);
    try {
      localStorage.setItem(PIN_KEY, JSON.stringify(next));
    } catch {
      // Private browsing may disable storage. The choice lasts until the page closes.
    }
  };

  return { list, togglePin, find: (instanceId) => list.find(({ component }) => component.instanceId === instanceId) };
}

function readPins(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(PIN_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}
