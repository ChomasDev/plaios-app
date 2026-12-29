import { ArrowUpRight, Cctv, ChevronRight, Clapperboard, MessageCircle, PanelsTopLeft, Search, X } from "lucide-react";
import { useEffect, useState } from "react";

import { standaloneHref } from "../../app/routes.js";
import { panelIcon } from "../../shared/kind-icons.js";
import type { RuntimeComponentDto } from "../../shared/types.js";
import { AssistantAnswer } from "../chat/assistant-answer.js";
import type { Turn } from "../conversations/use-conversations.js";
import { searchTargets, type Notice, type Target } from "./voice-navigation.js";

export function iconFor(target: Target) {
  if (target.kind === "cameras") return Cctv;
  if (target.title === "Creator Studio") return Clapperboard;
  return target.icon ? panelIcon("action", target.icon) : PanelsTopLeft;
}

/** Use the same standalone host and authenticated bridge as Main, including the plugin's own styles. */
export function PluginFrame({ target, onKeyDown }: { target: Target; onKeyDown(event: KeyboardEvent): void }) {
  const [doc, setDoc] = useState<Document | null>(null);
  useEffect(() => {
    doc?.addEventListener("keydown", onKeyDown);
    return () => doc?.removeEventListener("keydown", onKeyDown);
  }, [doc, onKeyDown]);

  return <iframe title={target.title} src={"/?voceFrame" + standaloneHref(target.instanceId)}
    allow="camera 'none'; microphone 'none'; geolocation 'none'"
    onLoad={event => setDoc(event.currentTarget.contentDocument)} />;
}

export type Layer =
  | { kind: "apps"; keys?: string[]; filter?: string; expanded?: boolean }
  | { kind: "notice"; notice: Notice }
  | { kind: "history" }
  | { kind: "answer"; id?: number };

interface Props {
  layer: Layer;
  floating: boolean;
  components: RuntimeComponentDto[];
  targets: Target[];
  turns: Turn[];
  onSelect(target: Target, filter?: string, expanded?: boolean): void;
  onRead(id: number): void;
  onAsk(question: string): void;
  onDismiss(): void;
}

export function VoicePanel({ layer, floating, components, targets, turns, onSelect, onRead, onAsk, onDismiss }: Props) {
  const style = `glass voice-panel ${floating ? "float" : ""}`;
  const close = !floating && <button className="icon panel-close" aria-label="Chiudi scheda" onClick={onDismiss}><X /></button>;

  if (layer.kind === "answer") {
    const turn = layer.id === undefined ? turns.at(-1) : turns.find(item => item.id === layer.id);
    if (!turn) return null;
    return <article className={style + " voice-answer"} aria-label="Risposta di PLAIOS">
      {close}
      <div className="voice-response">
        <AssistantAnswer turn={turn} components={components} onAsk={onAsk} />
      </div>
      <a className="voice-link" href="#chat">Apri nella chat <ArrowUpRight /></a>
    </article>;
  }

  if (layer.kind === "notice") {
    const { title, message, href, label } = layer.notice;
    return <article className={style + " recent"}>
      {close}<h2>{title}</h2><p role="status">{message}</p>
      <a className="voice-link" href={href}>{label} <ArrowUpRight /></a>
    </article>;
  }

  if (layer.kind === "history") {
    return <article className={style + " recent"}>
      {close}<h2>Richieste recenti</h2>
      {turns.length === 0 && <p>Qui ritrovi le risposte della chat corrente.</p>}
      {turns.slice(-6).reverse().map(turn => <button className="idea" key={turn.id} onClick={() => onRead(turn.id)}>
        <MessageCircle /><span>{turn.question || "Allegato"}</span><ChevronRight />
      </button>)}
      <a className="voice-link" href="#history">Cronologia <ArrowUpRight /></a>
    </article>;
  }

  const items = layer.keys ? targets.filter(item => layer.keys?.includes(item.key)) : targets;
  return <article className={style + " recent"} aria-label="Plugin">
    {close}<h2>{layer.keys ? "Quale vuoi aprire?" : "I tuoi plugin"}</h2>
    <PluginList items={items} choose={item => onSelect(item, layer.filter, layer.expanded)} />
    <a className="voice-link" href="#main">Apri Main <ArrowUpRight /></a>
  </article>;
}

function PluginList({ items, choose }: { items: Target[]; choose(item: Target): void }) {
  const [query, setQuery] = useState("");
  const found = searchTargets(items, query);
  return <>
    {items.length > 6 && <label className="plugin-search">
      <Search /><input type="search" aria-label="Cerca plugin" placeholder="Cerca plugin" value={query}
        onChange={event => setQuery(event.target.value)} onKeyDown={event => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing && found.length === 1) choose(found[0]);
          if (event.key === "Escape" && query) { event.preventDefault(); setQuery(""); }
        }} />
    </label>}
    {!found.length && <p>{query ? "Nessun plugin trovato." : "Non ci sono app disponibili."}</p>}
    {found.map(item => {
      const Icon = iconFor(item);
      const duplicate = items.some(other => other !== item && other.title === item.title);
      return <button className="idea" key={item.key} title={item.instanceId}
        onClick={() => choose(item)}>
        <Icon />
        <span>{item.title}{duplicate && <small>{item.instanceId}</small>}</span>
        {!item.available && <small>Configura</small>}
        <ChevronRight />
      </button>;
    })}
  </>;
}
