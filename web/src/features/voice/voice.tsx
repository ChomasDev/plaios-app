import { Button, cn, type CallScreen } from "@plaios/microfrontend";
import { AudioLines, X } from "lucide-react";
import { useState } from "react";

import type { RuntimeComponentDto } from "../../shared/types.js";
import type { App } from "../apps/apps-model.js";
import { Panel } from "../windows/floating-window.js";
import { CallCard } from "./call-card.js";
import { Dictation } from "./dictation.js";
import { LiveCall, useLiveVoice } from "./live-call.js";
import { useScreen, type Screen } from "./use-screen.js";
import "./voice.css";

type CallAgents = NonNullable<CallScreen["agents"]>;

const SIZE = { width: 372, height: 236 };

/** The button in the corner, on every page, and the call it opens. The call goes on while you move around. */
export function Voice({ components, apps, agents, isOpen, onOpenChange, onAsk }: {
  components: readonly RuntimeComponentDto[];
  apps: readonly App[];
  agents: CallAgents;
  isOpen: boolean;
  onOpenChange(isOpen: boolean): void;
  /** Gives what was said to an agent. */
  onAsk(text: string): void;
}) {
  const screen = useScreen(apps);
  const live = components.find(({ channel, kind, enabled, web, runtimeError }) => channel === "voice-live" && kind === "input" && enabled && web && !runtimeError);
  const close = () => onOpenChange(false);
  const label = isOpen ? "Chiudi la voce" : "Parla con PLAIOS";

  return <>
    <button
      type="button"
      aria-pressed={isOpen}
      aria-label={label}
      title={label}
      onClick={() => onOpenChange(!isOpen)}
      className={cn("voice-button fixed right-3 bottom-4 z-20 grid size-[60px] place-items-center rounded-full border bg-background text-primary transition-colors sm:right-6", isOpen ? "border-transparent bg-foreground text-background" : "hover:border-primary")}
    >
      {isOpen ? <X className="size-6" /> : <AudioLines className="size-6" />}
    </button>
    {isOpen ? <Panel id="voce" title="PLAIOS" size={SIZE} onClose={close}>
      {live ? <LiveOrDictation live={live} screen={screen} agents={agents} onAsk={onAsk} onEnd={close} /> : <Dictation screen={screen} onAsk={onAsk} />}
    </Panel> : null}
  </>;
}

function LiveOrDictation({ live, screen, agents, onAsk, onEnd }: {
  live: RuntimeComponentDto;
  screen: Screen;
  agents: CallAgents;
  onAsk(text: string): void;
  onEnd(): void;
}) {
  const { data, startCall, isPending, isReady } = useLiveVoice(live);
  // A page opened by a link has no right to sound until it is touched.
  const [isStarted, setStarted] = useState(() => navigator.userActivation?.hasBeenActive ?? true);

  if (isPending) return <CallCard mood="Mi collego…" isActive />;
  if (!isReady || !startCall) return <Dictation live={live} screen={screen} onAsk={onAsk} />;
  if (!isStarted) return <CallCard mood="Pronto" isActive={false} action={<Button onClick={() => setStarted(true)}>Parla</Button>} />;

  return <LiveCall component={live} data={data} startCall={startCall} screen={screen} agents={agents} onEnd={onEnd} />;
}
