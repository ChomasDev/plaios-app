import type { MainEntry, MainSummary } from "@plaios/core/domain";
import { kindLabels as kindNames } from "../../shared/health.js";
import type { RuntimeComponentDto } from "../../shared/types.js";

export type Filter = "all" | "attention" | "pinned";

export interface Panel {
  component: RuntimeComponentDto;
  title: string;
  summary?: MainSummary;
  pinned: boolean;
  duplicate?: boolean;
  status: "attention" | "busy" | "ok" | "idle" | "off";
}

export { kindNames };

const statusOrder = { attention: 0, busy: 1, ok: 2, idle: 3, off: 4 };

export function panelsFor(
  components: readonly RuntimeComponentDto[],
  entries: readonly MainEntry[],
  pins: readonly string[],
): Panel[] {
  const summaries = new Map(entries.map(({ instanceId, summary }) => [instanceId, summary]));
  const pinned = new Set(pins);
  const panels = components.map((component): Panel => {
    const summary = summaries.get(component.instanceId);
    const status = !component.enabled ? "off"
      : component.runtimeError || component.webPortError ? "attention"
      : summary?.status ?? "idle";

    return {
      component,
      summary,
      title: summary?.title ?? displayName(component.packageId),
      status,
      pinned: pinned.has(component.instanceId),
    };
  });

  const counts = new Map<string, number>();
  for (const { title } of panels) counts.set(title, (counts.get(title) ?? 0) + 1);
  for (const panel of panels) panel.duplicate = (counts.get(panel.title) ?? 0) > 1;

  return panels.sort((a, b) => a.title.localeCompare(b.title, "it", { numeric: true })
    || a.component.instanceId.localeCompare(b.component.instanceId));
}

export function overview(panels: readonly Panel[]): Panel[] {
  return panels.filter((item) => item.summary || item.pinned || item.status === "attention")
    .sort((a, b) => Number(b.status === "attention") - Number(a.status === "attention")
      || Number(b.pinned) - Number(a.pinned)
      || statusOrder[a.status] - statusOrder[b.status]);
}

export function filterPanels(panels: readonly Panel[], search: string, filter: Filter): Panel[] {
  const terms = normalize(search).split(/\s+/).filter(Boolean);

  return panels.filter(({ component, title, status, pinned }) => {
    if (filter === "pinned" && !pinned) return false;
    if (filter === "attention" && status !== "attention") return false;

    const fields = normalize([
      title,
      component.packageName,
      component.instanceId,
      component.id,
      component.channel,
      component.kind,
      kindNames[component.kind],
      component.webPort,
    ].join(" "));

    return terms.every((term) => fields.includes(term));
  });
}

function normalize(value: string) {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("it");
}

function displayName(id: string) {
  return id.replace(/^action-/, "").replace(/[-_]+/g, " ").replace(/\b[a-z]/g, (char) => char.toUpperCase());
}
