import { hasCameras } from "../cameras/camera-model.js";
import type { App } from "../apps/apps-model.js";

/** Something the voice can show in a window. */
export interface Target {
  /** The id of its window. */
  id: string;
  kind: "app" | "cameras";
  app: App;
  title: string;
  aliases: string[];
  available: boolean;
}

export type Command =
  | { type: "open"; choices: Target[]; about: string; expanded?: true }
  | { type: "resize"; expanded: boolean }
  | { type: "close" }
  | { type: "ask" };

export function targetsFor(apps: readonly App[]): Target[] {
  return apps.flatMap((app) => {
    const { component, title, duplicate } = app;
    const { packageId, packageName, id, instanceId } = component;
    const isRunning = component.enabled && !component.runtimeError;
    const names = [title, title.replace(/\s+/g, ""), packageId, packageId.replace(/^action-/, ""), packageName, id, instanceId];
    const targets: Target[] = [];

    if (component.web) targets.push({
      id: instanceId,
      kind: "app",
      app,
      title: duplicate ? `${title} (${id})` : title,
      aliases: names.map(normalize),
      available: isRunning,
    });
    if (hasCameras(component)) targets.push({
      id: `cameras/${instanceId}`,
      kind: "cameras",
      app,
      title: duplicate ? `Telecamere (${id})` : "Telecamere",
      aliases: ["telecamere"],
      available: isRunning && component.hasDataBridge,
    });

    return targets;
  }).sort((a, b) => Number(b.available) - Number(a.available));
}

/**
 * What a sentence asks of the windows. Only a request that is nothing else skips the agent:
 * "apri le liste" opens a window, "mostra la lista della spesa" is a question.
 */
export function commandFor(sentence: string, targets: readonly Target[], front?: Target): Command {
  const text = normalize(sentence).replace(/^(?:ehi |ok )?plaios /, "").replace(/^(?:per favore |puoi |mi puoi )/, "").replace(/ per favore$/, "");

  if (/^(?:chiudi|indietro|chiudi (?:la finestra|l app))$/.test(text)) return { type: "close" };
  if (front && /^(?:chiudi|nascondi) /.test(text) && front.aliases.includes(withoutArticle(text.replace(/^\w+ /, "")))) return { type: "close" };
  if (front && /^(?:espandi|ingrandisci|allarga|a (?:tutto|pieno) schermo)(?: la finestra)?$/.test(text)) return { type: "resize", expanded: true };
  if (front && /^(?:riduci|rimpicciolisci|esci da (?:tutto|pieno) schermo)(?: la finestra)?$/.test(text)) return { type: "resize", expanded: false };

  const request = text.replace(/^(?:apri(?:mi)?(?:re)?|mostra(?:mi|re)?|fammi vedere|fai vedere|vedi|vai a|voglio vedere|passa a) /, "");
  if (request === text) return { type: "ask" };

  const isExpanded = / (?:a (?:tutto|pieno) schermo|in grande)$/.test(request);
  const name = withoutArticle(request.replace(/ (?:a (?:tutto|pieno) schermo|in grande)$/, ""));
  const open = (found: Target[], about = ""): Command => {
    const available = found.filter((target) => target.available);

    return { type: "open", choices: available.length ? available : found, about, ...(isExpanded ? { expanded: true } : {}) };
  };

  const apps = targets.filter(({ kind, aliases }) => kind === "app" && aliases.includes(name));
  if (apps.length) return open(apps);

  const camera = /^(?:tutte le )?(?:telecamer[ae]|videocamer[ae]|videosorveglianza)(?: (.+))?$/.exec(name);
  const cameras = targets.filter(({ kind }) => kind === "cameras");
  if (camera && cameras.length) return open(front?.kind === "cameras" ? [front] : cameras, withoutArticle(camera[1] ?? ""));

  return { type: "ask" };
}

function normalize(text: string): string {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function withoutArticle(text: string): string {
  return text.replace(/^(?:(?:di|del|dell|dello|della|in|a|al|alla|all|nel|nella|dal|da|dall|dalla) )?(?:(?:la|le|lo|l|il|i|gli) )?/, "");
}
