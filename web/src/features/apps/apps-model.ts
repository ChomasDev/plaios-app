import type { MainEntry } from "@plaios/core/domain";

import { kindLabels } from "../../shared/health.js";
import type { InterfaceKind, RuntimeComponentDto } from "../../shared/types.js";

/** An installed component as the owner knows it: with a name, an icon and a page. */
export interface App {
  component: RuntimeComponentDto;
  title: string;
  icon?: string;
  /** Another one has the same title, so its identifier tells them apart. */
  duplicate: boolean;
  pinned: boolean;
}

/** Kinds that do something for the owner. The others are the plumbing, found by searching or in the settings. */
const EVERYDAY: ReadonlySet<InterfaceKind> = new Set(["action", "memory", "approvals", "events"]);

export function appsFor(components: readonly RuntimeComponentDto[], entries: readonly MainEntry[], pins: readonly string[]): App[] {
  const icons = new Map(entries.map(({ instanceId, summary }) => [instanceId, summary.icon]));
  const titles = components.map(({ title }) => title);

  return components
    .map((component, index) => ({
      component,
      title: titles[index]!,
      icon: icons.get(component.instanceId),
      duplicate: titles.filter((title) => title === titles[index]).length > 1,
      pinned: pins.includes(component.instanceId),
    }))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned)
      || a.title.localeCompare(b.title, "it", { numeric: true })
      || a.component.instanceId.localeCompare(b.component.instanceId));
}

/** Without a search only the everyday apps show; a search looks through everything installed. */
export function searchApps(apps: readonly App[], search: string): App[] {
  const terms = normalize(search).split(/\s+/).filter(Boolean);
  if (!terms.length) return apps.filter(({ component, pinned }) => pinned || (component.enabled && (component.contributesToMain || EVERYDAY.has(component.kind))));

  return apps.filter(({ component, title }) => {
    const { packageName, instanceId, id, channel, kind, webPort } = component;
    const fields = normalize([title, packageName, instanceId, id, channel, kind, kindLabels[kind], webPort].join(" "));

    return terms.every((term) => fields.includes(term));
  });
}

function normalize(value: string): string {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("it");
}
