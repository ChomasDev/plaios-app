import { Button, cn, type CallScreen, type CallState, type LiveCall as Call, type StartCall } from "@plaios/microfrontend";
import { useQuery } from "@tanstack/react-query";
import { Mic, MicOff } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import type { RuntimeComponentDto } from "../../shared/types.js";
import { toInstance } from "../surface/instance.js";
import { useComponentData } from "../surface/use-component-data.js";
import { CallCard } from "./call-card.js";
import type { Screen } from "./use-screen.js";

const SHOWN_LINES = 2;
/** Below this a side is only breathing. */
const SPEAKING = 0.06;

/** Whether a package can hold a live conversation, as its own data says. */
const isReady = (data: unknown): boolean => (data as { configured?: boolean } | undefined)?.configured === true;

export function useLiveVoice(component: RuntimeComponentDto) {
  const data = useComponentData(component);
  const moduleUrl = component.web!.moduleUrl;
  const module = useQuery({
    queryKey: ["voice-module", moduleUrl],
    queryFn: async () => await import(/* @vite-ignore */ moduleUrl) as { startCall?: StartCall },
    staleTime: Infinity,
    retry: false,
  });

  return {
    data: data.data,
    startCall: module.data?.startCall,
    isPending: data.isPending || module.isPending,
    isReady: isReady(data.data) && module.data?.startCall !== undefined,
  };
}

/** A conversation with a voice model. The package runs it; here it is only drawn, and it lasts as long as its window. */
export function LiveCall({ component, data, startCall, screen, agents, onEnd }: {
  component: RuntimeComponentDto;
  data: unknown;
  startCall: StartCall;
  screen: Screen;
  agents: NonNullable<CallScreen["agents"]>;
  onEnd(): void;
}) {
  const [state, setState] = useState<CallState>({ status: "connecting", lines: [] });
  const [isMuted, setMuted] = useState(false);
  const [round, setRound] = useState(0);
  const [isSpeaking, setSpeaking] = useState(false);
  const call = useRef<Call>(undefined);
  // The call outlives many renders, while the apps and their windows change.
  const latest = useRef({ data, screen, agents, onEnd });
  latest.current = { data, screen, agents, onEnd };

  useEffect(() => {
    const find = (title: string) => latest.current.screen.targets.find((target) => target.available && target.title === title);
    const timer = setTimeout(() => {
      call.current = startCall({
        component: toInstance(component),
        data: latest.current.data,
        screen: {
          apps: latest.current.screen.targets.filter(({ available }) => available).map(({ title }) => title),
          open: (title, about) => {
            const target = find(title);
            return target !== undefined && latest.current.screen.open(target, about);
          },
          close: (title) => {
            const target = find(title);
            if (target) latest.current.screen.close(target.id);
            return target !== undefined;
          },
          agents: {
            start: (task) => latest.current.agents.start(task),
            show: () => latest.current.agents.show(),
          },
        },
        onChange: (next) => {
          setState(next);
          if (next.status === "ended" && !next.error) latest.current.onEnd();
        },
      });
    });

    return () => {
      clearTimeout(timer);
      call.current?.end();
    };
    // The same call goes on when the component's data refreshes; only "Riprova" starts another one.
  }, [startCall, round]);

  const level = useCallback(() => {
    const { user = 0, assistant = 0 } = call.current?.levels ?? {};
    setSpeaking(assistant > SPEAKING && assistant >= user);

    return Math.max(user, assistant);
  }, []);

  const mute = () => {
    call.current?.mute(!isMuted);
    setMuted(!isMuted);
  };
  const retry = () => {
    setState({ status: "connecting", lines: [] });
    setMuted(false);
    setRound(round + 1);
  };

  const { status, lines, error } = state;
  const mood = status === "connecting" ? "Mi collego…" : status === "ended" ? "Chiamata finita" : isSpeaking ? "Rispondo" : isMuted ? "Microfono spento" : "Ti ascolto";

  return <CallCard
    mood={mood}
    isActive={status !== "ended"}
    level={level}
    action={status === "live" ? <button
      type="button"
      onClick={mute}
      aria-pressed={isMuted}
      title={isMuted ? "Riaccendi il microfono" : "Spegni il microfono"}
      aria-label={isMuted ? "Riaccendi il microfono" : "Spegni il microfono"}
      className="grid size-10 shrink-0 place-items-center rounded-full bg-foreground/5 transition-colors hover:bg-foreground/10 aria-pressed:text-destructive"
    >{isMuted ? <MicOff className="size-[18px]" /> : <Mic className="size-[18px]" />}</button> : null}
  >
    {lines.filter(({ role }) => role !== "tool").slice(-SHOWN_LINES).map(({ role, text }, index) => <p key={index} className={cn("text-pretty [overflow-wrap:anywhere]", role === "user" && "text-muted-foreground")}>{text}</p>)}
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    {status === "ended" ? <Button size="sm" onClick={retry}>Riprova</Button> : null}
  </CallCard>;
}
