import { useEffect } from "react";

import { ChatView } from "../features/chat/chat-view.js";
import { Composer } from "../features/chat/composer.js";
import { useSend } from "../features/chat/use-send.js";
import { useApps } from "../features/apps/use-apps.js";
import { useAnswersInChat, useHome } from "../features/home/use-home.js";
import type { Conversations } from "../features/conversations/use-conversations.js";
import type { ChatAttachmentDto, RuntimeComponentDto } from "../shared/types.js";
import { Dock } from "./shell.js";

const query = new URLSearchParams(location.search);

/** `?embed`: the chat alone, for a host app (PLAIOS Desktop) that lists the conversations itself, or for a window with one conversation. */
export const EMBEDDED = query.has("embed");
const conversationId = query.get("conversation");

type HostMessage = { type: "plaios:open"; id: string } | { type: "plaios:new" };

/** The host opens a conversation with postMessage and reads the open one from the page title. */
export function EmbeddedChat({ components, conversations }: { components: RuntimeComponentDto[]; conversations: Conversations }) {
  const { select, startNew, refresh, currentId, turns } = conversations;
  const send = useSend(conversations);
  const home = useHome();
  const apps = useApps(components);
  useAnswersInChat(home, refresh);
  const title = conversations.conversations.find(({ id }) => id === currentId)?.title;

  useEffect(() => {
    if (conversationId) select(conversationId);

    const onMessage = ({ origin, data }: MessageEvent<HostMessage>) => {
      if (origin !== location.origin) return;
      if (data?.type === "plaios:open" && typeof data.id === "string") select(data.id);
      else if (data?.type === "plaios:new") startNew();
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [select, startNew]);
  useEffect(() => { document.title = conversationId ? title ?? "PLAIOS" : currentId; }, [currentId, title]);

  const onSend = (text: string, attachments?: ChatAttachmentDto[]) => void send(currentId, text, attachments);

  return <main className="relative min-h-0 flex-1 overflow-hidden">
    <ChatView components={components} conversations={conversations} home={home} apps={apps} onSend={onSend} />
    <Dock alone><Composer key={currentId} placeholder={turns.length ? "Scrivi" : "Cosa c’è da fare?"} busy={turns.some(({ streaming }) => streaming)} onSend={onSend} /></Dock>
  </main>;
}
