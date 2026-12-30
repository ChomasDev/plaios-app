import { cn } from "@plaios/microfrontend";
import { Suspense, lazy, useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { AgentPane } from "../features/agents/agent-pane.js";
import { faceOf } from "../features/agents/agents-model.js";
import { useAgents } from "../features/agents/use-agents.js";
import { AppPage } from "../features/apps/app-page.js";
import { useAppWindow } from "../features/apps/use-app-window.js";
import { useApps } from "../features/apps/use-apps.js";
import { CanvasView } from "../features/canvas/canvas-view.js";
import { useAskInChat } from "../features/chat/ask.js";
import { ChatView } from "../features/chat/chat-view.js";
import { Composer, type ComposerProps } from "../features/chat/composer.js";
import type { Guess } from "../features/chat/predictor.js";
import { usePredictions } from "../features/chat/use-predictions.js";
import { useSend } from "../features/chat/use-send.js";
import { HistoryView } from "../features/conversations/history-view.js";
import type { Conversations } from "../features/conversations/use-conversations.js";
import { HomeView } from "../features/home/home-view.js";
import { useAnswersInChat, useHome } from "../features/home/use-home.js";
import { Voice } from "../features/voice/voice.js";
import { useEscape } from "../features/windows/use-escape.js";
import { componentHealth } from "../shared/health.js";
import type { ChatAttachmentDto, RuntimeComponentDto } from "../shared/types.js";
import { Header } from "./header.js";
import { agentHref, homeHref, type Route } from "./routes.js";
import type { Theme } from "./use-theme.js";

const ManageView = lazy(() => import("./manage-view.js").then(({ ManageView: view }) => ({ default: view })));

/** The page around everything: the header, one view, and the input that floats over home, agents and chat. */
export function Shell({ route, components, conversations, theme }: {
  route: Route;
  components: RuntimeComponentDto[];
  conversations: Conversations;
  theme: Theme;
}) {
  const agents = useAgents(conversations);
  const apps = useApps(components);
  const home = useHome();
  const send = useSend(conversations);
  const openWindow = useAppWindow();
  const predictions = usePredictions(agents.active, apps.list);
  const [offer, setOffer] = useState<{ text: string }>();
  const [isCalling, setCalling] = useState(false);

  const { select, startNew, refresh, currentId } = conversations;
  const openId = route.view === "agent" ? route.selectedId : undefined;
  const entry = [...agents.active, ...agents.finished].find(({ id }) => id === openId);
  const conversation = conversations.conversations.find(({ id }) => id === openId);
  const app = route.view === "main" && route.selectedId ? { app: apps.find(route.selectedId) } : undefined;
  const isHome = (route.view === "main" && !app) || route.view === "agent" || route.view === "voce";

  // The open agent is also the current conversation: it loads, counts as read, and "a tutta pagina" shows it.
  const isConversation = conversation !== undefined;
  useEffect(() => { if (openId && isConversation) select(openId); }, [openId, isConversation, select]);
  // It may have started on another device: until its conversation is here, the input could not write to it.
  const isMissing = entry?.sessionId !== undefined && !isConversation;
  useEffect(() => { if (isMissing) void refresh().catch(() => undefined); }, [openId, isMissing, refresh]);
  useAnswersInChat(home, refresh);
  useEscape(() => { location.hash = homeHref; }, openId !== undefined);

  // `#voce` is a link that starts the conversation: the page underneath is the home.
  useEffect(() => {
    if (route.view !== "voce") return;

    setCalling(true);
    location.replace(homeHref);
  }, [route.view]);

  const start = useCallback((text: string, attachments?: ChatAttachmentDto[]) => {
    const id = startNew();
    void send(id, text, attachments);
    location.hash = agentHref(id);
    return id;
  }, [startNew, send]);
  useAskInChat(start);

  const target = openId ? (isConversation ? openId : undefined) : route.view === "chat" ? currentId : undefined;
  const reply = useCallback((text: string, attachments?: ChatAttachmentDto[]) => {
    if (target) void send(target, text, attachments);
    else start(text, attachments);
  }, [target, send, start]);

  const onOpen = ({ kind, target: id }: Guess) => {
    if (kind === "agent") location.hash = agentHref(id!);
    const found = kind === "app" ? apps.find(id!) : undefined;
    if (found) openWindow(found);
  };

  const startedByVoice = useRef<string>(undefined);
  const callAgents = {
    start: (task: string) => {
      startedByVoice.current = start(task);
      return true;
    },
    show: () => {
      const [newest] = [...agents.active, ...agents.finished].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
      const id = startedByVoice.current ?? newest?.id;
      if (id) location.hash = agentHref(id);
      return id !== undefined;
    },
  };

  const turns = target === undefined ? [] : conversations.conversations.find(({ id }) => id === target)?.turns ?? [];
  const isAgentWaiting = entry?.state === "wait";
  const composer: ComposerProps = {
    placeholder: target && turns.length ? (isAgentWaiting ? "Rispondi" : openId ? "Scrivi a questo agente" : "Scrivi") : "Cosa c’è da fare?",
    recipient: openId && target ? { name: entry?.title ?? conversation!.title, face: entry ? faceOf(entry.state) : "rest" } : undefined,
    busy: turns.some(({ streaming }) => streaming),
    predictions,
    offer,
    onSend: reply,
    onOpen,
  };

  return <div className="relative flex h-svh flex-col overflow-hidden">
    <Header route={route} apps={apps.list} attention={components.filter((item) => componentHealth(item) === "error").length} />
    <main className="relative min-h-0 flex-1">
      {isHome ? <div className={cn("h-full", openId && "lg:grid lg:grid-cols-[440px_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)]")}>
        <Scroller className={cn(openId && "border-r max-lg:hidden")}>
          <HomeView agents={agents} home={home} apps={apps} openId={openId} openAgentId={route.agentId} onStart={start} onOffer={(text) => setOffer({ text })} />
        </Scroller>
        {openId ? <AgentPane key={openId} id={openId} agentId={route.agentId} entry={entry} conversation={conversation} components={components} home={home} apps={apps} onAsk={reply} /> : null}
      </div> : null}
      {app ? <Scroller key={route.selectedId}><AppPage app={app.app} onPin={() => apps.togglePin(route.selectedId!)} /></Scroller> : null}
      {route.view === "chat" ? <ChatView components={components} conversations={conversations} home={home} apps={apps} onSend={reply} /> : null}
      {route.view === "canvas" ? <CanvasView components={components} /> : null}
      {route.view === "history" ? <Scroller><HistoryView conversations={conversations} /></Scroller> : null}
      {["components", "store", "settings"].includes(route.view) ? <Suspense><ManageView route={route} components={components} theme={theme} /></Suspense> : null}
      {isHome || route.view === "chat" ? <Dock beside={openId !== undefined}><Composer key={target ?? "new"} {...composer} /></Dock> : null}
    </main>
    <Voice components={components} apps={apps.list} agents={callAgents} isOpen={isCalling} onOpenChange={setCalling} onAsk={reply} />
  </div>;
}

export function Scroller({ className, children }: { className?: string; children: ReactNode }) {
  const element = useRef<HTMLDivElement>(null);

  return <div ref={element} className={cn("h-full overflow-x-hidden overflow-y-auto overscroll-contain [scrollbar-width:thin]", className)}>{children}</div>;
}

/** Floats at the bottom, over a page that fades out under it. */
export function Dock({ beside, alone, children }: {
  /** Next to the column of the agents. */
  beside?: boolean;
  /** No voice button in the corner to leave room for. */
  alone?: boolean;
  children: ReactNode;
}) {
  return <div className={cn(
    "pointer-events-none absolute inset-x-0 bottom-0 z-10 px-3 pb-4 before:absolute before:inset-x-0 before:-top-11 before:bottom-0 before:bg-linear-to-t before:from-background before:from-40% before:to-transparent sm:px-6",
    beside && "lg:left-[440px] lg:pr-6 lg:pl-10",
  )}>
    <div className={cn("relative mx-auto max-w-[720px]", !alone && "max-[900px]:mr-[70px]", beside && "lg:mr-[76px] lg:ml-0 lg:max-w-[800px]")}>{children}</div>
  </div>;
}
