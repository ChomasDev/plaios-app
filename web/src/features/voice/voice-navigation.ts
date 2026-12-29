import type { MainEntry } from "@plaios/core/domain";
import type { RuntimeComponentDto } from "../../shared/types.js";
import { panelsFor } from "../main/main-model.js";
import { selectCameras, type Camera } from "./camera-model.js";

export type Target = {
  key: string;
  instanceId: string;
  title: string;
  kind: "cameras" | "plugin";
  available: boolean;
  icon?: string;
  featured: boolean;
  aliases: string[];
};

export type Notice = { title: string; message: string; href: string; label: string };
export type Command =
  | { type: "open"; choices: Target[]; filter: string; expanded?: boolean }
  | { type: "notice"; notice: Notice }
  | { type: "resize"; expanded: boolean }
  | { type: "close" | "catalog" | "chat" };

export function isHomeAssistant(item: RuntimeComponentDto) {
  return item.packageName === "@plaios/action-home-assistant" && item.kind === "action"
    && (item.id === "home-assistant.action" || item.id === "home-assistant.jev");
}

function isStudio(item: RuntimeComponentDto) {
  return item.packageName === "@plaios/creator-studio" && item.id === "creator-studio.action";
}

function normalize(text: string) {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function targetNotice(target: Target, component?: RuntimeComponentDto): Notice | undefined {
  const title = target.title;
  if (!component) return {
    title, message: "Questo plugin non è più presente.", href: "#components", label: "Apri Build",
  };
  const plugin = target.kind === "cameras" ? "Home Assistant" : title;
  const message = !component.enabled ? `${plugin} è disattivato.`
    : component.runtimeError ? `Controlla la configurazione di ${plugin}.`
    : target.kind === "cameras" && !component.hasDataBridge ? "Home Assistant non espone i dati delle telecamere."
    : target.kind === "plugin" && !component.web ? "Il plugin non espone una pagina."
    : undefined;
  if (message) return { title, message, href: "#component/" + encodeURIComponent(component.instanceId), label: "Configura in Build" };
}

/** Keep only routing metadata in the launcher. Module URLs and credentials never come from the transcript. */
export function targetsFor(components: RuntimeComponentDto[], entries: MainEntry[] = []): Target[] {
  const targets: Target[] = [];
  for (const { component, title, summary } of panelsFor(components, entries, [])) {
    const { instanceId, packageId, id, packageName } = component;
    function add(kind: Target["kind"], name: string, aliases: string[]) {
      const target = {
        key: kind + "/" + instanceId, kind, instanceId, title: name, icon: summary?.icon,
        featured: kind === "cameras" || isStudio(component) || !!summary,
        aliases: aliases.map(normalize), available: false,
      };
      target.available = !targetNotice(target, component);
      targets.push(target);
    }
    if (isHomeAssistant(component)) add("cameras", "Telecamere", ["telecamere"]);
    if (component.web || isStudio(component)) {
      add("plugin", title, [title, packageId, packageId.replace(/^action-/, ""), packageName, id, instanceId, ...(isStudio(component) ? ["creatorstudio", "studio creator"] : [])]);
    }
  }
  return targets.sort((a, b) => Number(b.available) - Number(a.available) || Number(b.featured) - Number(a.featured));
}

export function searchTargets(targets: Target[], search: string) {
  const tokens = normalize(search).split(" ").filter(Boolean);
  return targets.filter(item => tokens.every(token => item.aliases.some(alias => alias.includes(token))));
}

function missing(name: string, packageId: string): Command {
  return { type: "notice", notice: {
    title: name, message: `Installa ${name} per aprire questa vista.`,
    label: "Cerca nello Store", href: "#store/" + packageId,
  } };
}

function withoutArticle(text: string) {
  return text.replace(/^(?:(?:di|del|dell|dello|della|in|a|al|alla|all|nel|nella|dal|da|dall|dalla) )?(?:(?:la|le|lo|l|il|i|gli) )?/, "");
}

export function commandFor(input: string, targets: Target[], active?: Target, cameras: Camera[] = []): Command {
  const text = normalize(input).replace(/^(?:ehi |ok )?plaios /, "").replace(/^(?:per favore |puoi |mi puoi )/, "").replace(/ per favore$/, "");
  if (/^(?:chiudi|indietro|torna al blob|torna alla home|chiudi (?:la finestra|il pannello|l app))$/.test(text)) return { type: "close" };
  if (active && /^(?:chiudi|nascondi) /.test(text) && active.aliases.includes(withoutArticle(text.replace(/^\w+ /, "")))) return { type: "close" };
  if (active && /^(?:espandi|ingrandisci|allarga|a (?:tutto|pieno) schermo)(?: la finestra)?$/.test(text)) return { type: "resize", expanded: true };
  if (active && /^(?:riduci|rimpicciolisci|esci da (?:tutto|pieno) schermo)(?: la finestra)?$/.test(text)) return { type: "resize", expanded: false };

  const request = text.replace(/^(?:apri(?:mi)?(?:re)?|mostra(?:mi|re)?|msotra|fammi vedere|fai vedere|vedi|vai a|voglio vedere|passa a) /, "");
  const expanded = / (?:a (?:tutto|pieno) schermo|in grande)$/.test(request) || undefined;
  const name = withoutArticle(request.replace(/ (?:a (?:tutto|pieno) schermo|in grande)$/, ""));
  if (/^(?:plugin|app|applicazioni|elenco plugin|plugin installati)$/.test(name)) return { type: "catalog" };
  if (request !== text && /(?:https?:|javascript:|data:|:\/\/|www\.|[<>])/i.test(input)) {
    return { type: "notice", notice: {
      title: "Apri un plugin", message: "Qui puoi aprire le interfacce installate in PLAIOS.", label: "Vedi i plugin", href: "#main",
    } };
  }
  const plugins = targets.filter(target => target.kind === "plugin" && target.aliases.includes(name));
  const open = (choices: Target[], filter = ""): Command => {
    const ready = choices.filter(item => item.available);
    return { type: "open", choices: ready.length ? ready : choices, filter, expanded };
  };
  if (plugins.length) return open(plugins);
  if (/^(?:creator ?studio|studio creator)$/.test(name)) return missing("Creator Studio", "creator-studio");

  const camera = /^(?:tutte le )?(?:telecamer[ae]|videocamer[ae]|videosorveglianza|cam)(?: (.+))?$/.exec(name);
  if (camera) {
    const choices = targets.filter(target => target.kind === "cameras");
    if (!choices.length) return missing("Home Assistant", "action-home-assistant");
    const filter = withoutArticle(camera[1] ?? "");
    return open(active?.kind === "cameras" ? [active] : choices, filter);
  }
  if (active?.kind === "cameras") {
    if (/^(?:(?:torna|ritorna|passa) alla )?(?:griglia|tutte|panoramica)$/.test(name)) return open([active]);
    if (name && selectCameras(cameras, name).length) return open([active], name);
  }
  return { type: "chat" };
}
