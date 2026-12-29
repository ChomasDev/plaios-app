import { useQueryClient } from "@tanstack/react-query";
import { Cctv, Clapperboard, History, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import type { RuntimeComponentDto } from "../../shared/types.js";
import { useSend } from "../chat/use-send.js";
import type { Conversations } from "../conversations/use-conversations.js";
import { useMainEntries } from "../main/use-main-entries.js";
import { componentDataKey } from "../surface/use-component-data.js";
import { cameraFeed } from "./camera-model.js";
import { Cameras } from "./cameras.js";
import { Mark, VoiceComposer, VoiceStage, voiceState, VoiceWindow } from "./orb/controls.js";
import { useFloatingLayout } from "./orb/floating.js";
import { closeWindow } from "./orb/motion.js";
import { useVoice } from "./orb/voice.js";
import { commandFor, targetNotice, targetsFor, type Target } from "./voice-navigation.js";
import { iconFor, PluginFrame, VoicePanel, type Layer } from "./voice-panels.js";
import "./orb/shell.css";
import "./voice.css";

interface Props { components: RuntimeComponentDto[]; conversations: Conversations }
interface OpenApp { target: Target; filter: string; expanded: boolean }

export default function VoiceView({ components, conversations }: Props) {
  const [draft, setDraft] = useState("");
  const [app, setApp] = useState<OpenApp>();
  const [layer, setLayer] = useState<Layer>();
  const input = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLElement>(null);
  const field = useFloatingLayout();
  const client = useQueryClient();
  const { busy, send: ask } = useSend(conversations);
  const voice = useVoice(send);
  const { isPrompt, capturing, status } = voiceState(voice);
  const entries = useMainEntries(false);
  const targets = useMemo(() => targetsFor(components, entries.data), [components, entries.data]);
  const find = (item: Target) => components.find(component => component.instanceId === item.instanceId);
  const component = app && find(app.target);
  const problem = app && targetNotice(app.target, component);
  const windowed = !!app && !problem;
  const visible = layer ?? (problem && { kind: "notice", notice: problem } as const);
  const compact = windowed || (!capturing && !!(isPrompt || visible));

  useEffect(() => {
    const viewport = window.visualViewport;
    function fit() {
      const height = viewport?.height ?? window.innerHeight;
      root.current?.style.setProperty("--frame-height", `${Math.max(height, 240)}px`);
    }
    fit();
    viewport?.addEventListener("resize", fit);
    window.addEventListener("resize", fit);
    return () => {
      viewport?.removeEventListener("resize", fit);
      window.removeEventListener("resize", fit);
    };
  }, []);

  function open(target: Target, filter = "", expanded?: boolean) {
    const notice = targetNotice(target, find(target));
    if (notice) return setLayer({ kind: "notice", notice });
    setLayer(undefined);
    setApp({ target, filter, expanded: expanded ?? (app?.target.key === target.key && app.expanded) });
  }

  function dismiss() {
    if (voice.mode !== "idle") return voice.cancel();
    if (layer) return setLayer(undefined);
    closeWindow(field.current, () => setApp(previous => previous === app ? undefined : previous));
  }

  function show(kind: "apps" | "history") {
    voice.cancel();
    setLayer(layer?.kind === kind ? undefined : { kind });
  }

  function send(value: string) {
    const message = value.trim();
    if (!message) return;
    voice.cancel();
    setDraft("");
    if (matchMedia("(pointer: coarse)").matches) input.current?.blur();
    const current = app?.target;
    const feed = current?.kind === "cameras" && cameraFeed(client.getQueryData(componentDataKey(current.instanceId)));
    const command = commandFor(message, targets, current, feed && feed.status === "ready" ? feed.cameras : []);
    switch (command.type) {
      case "close":
        if (layer) return setLayer(undefined);
        return closeWindow(field.current, () => setApp(previous => previous === app ? undefined : previous));
      case "resize":
        setLayer(undefined);
        if (app) setApp({ ...app, expanded: command.expanded });
        return;
      case "catalog":
        return setLayer({ kind: "apps" });
      case "notice":
        return setLayer({ kind: "notice", notice: command.notice });
      case "open":
        if (command.choices.length === 1) return open(command.choices[0], command.filter, command.expanded);
        return setLayer({ kind: "apps", keys: command.choices.map(item => item.key), filter: command.filter, expanded: command.expanded });
      case "chat":
        if (busy || conversations.turns.at(-1)?.streaming) return setDraft(message);
        setLayer({ kind: "answer" });
        void ask(message);
    }
  }

  function keyDown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      input.current?.focus();
    }
    if (event.key !== "Escape") return;
    if (voice.mode !== "idle" || visible) return dismiss();
    const target = event.target as HTMLElement | null;
    if (target?.ownerDocument !== document && target?.matches?.("input, textarea, [contenteditable=true]")) {
      target.blur();
      return;
    }
    if (app?.expanded) return setApp({ ...app, expanded: false });
    if (app?.filter) return setApp({ ...app, filter: "" });
    dismiss();
  }

  useEffect(() => {
    document.addEventListener("keydown", keyDown);
    return () => document.removeEventListener("keydown", keyDown);
  });

  const panel = visible && !capturing && <VoicePanel layer={visible} floating={!windowed}
    targets={targets} components={components} turns={conversations.turns} onSelect={open}
    onAsk={send} onRead={id => setLayer({ kind: "answer", id })} onDismiss={dismiss} />;

  return <main className="plaios-voice standalone" ref={root} lang="it">
    <section className="shell" aria-label="PLAIOS Voce" data-window={windowed}
      data-expanded={windowed && app.expanded} data-compact={compact} data-listening={capturing}>
      <header>
        <a href="#main" title="Torna a Main" aria-label="PLAIOS · Torna a Main"><Mark /></a>
        <div className="tools">
          {!capturing && !isPrompt && <button className="icon" aria-label="Richieste recenti" title="Richieste recenti"
            aria-pressed={layer?.kind === "history"} onClick={() => show("history")}><History /></button>}
          {(capturing || compact) && <button className="icon dismiss" aria-label="Chiudi" title="Chiudi" onClick={dismiss}><X /></button>}
        </div>
      </header>

      <VoiceStage voice={voice} field={field} compact={compact} windowed={windowed}
        overlay={windowed && panel} onDismissOverlay={dismiss}>
        {windowed ? <VoiceWindow key={app.target.key} title={app.target.title} icon={iconFor(app.target)}
          expanded={app.expanded} onExpand={() => setApp({ ...app, expanded: !app.expanded })} onClose={dismiss}
          onGrid={app.filter ? () => setApp({ ...app, filter: "" }) : undefined}>
          {app.target.kind === "cameras"
            ? <Cameras component={component} paused={isPrompt || !!panel} filter={app.filter} onFilter={filter => setApp({ ...app, filter })} onKeyDown={keyDown} />
            : <PluginFrame target={app.target} onKeyDown={keyDown} />}
        </VoiceWindow> : panel}
      </VoiceStage>

      <footer>
        <VoiceComposer voice={voice} input={input} draft={draft} setDraft={setDraft} onSubmit={() => send(draft)}
          onBrowse={() => show("apps")} active={layer?.kind === "apps"} browseLabel="Esplora plugin"
          continuing={windowed || layer?.kind === "answer"} busy={busy} />
        {capturing && windowed && <div className="windowStatus" role="status">{status}</div>}
        {!compact && !capturing && !draft.trim() && <div className="quick">
          <button onClick={() => send("Mostra le telecamere")}><Cctv />Telecamere</button>
          <button onClick={() => send("Apri Creator Studio")}><Clapperboard />Creator Studio</button>
        </div>}
      </footer>
    </section>
  </main>;
}
