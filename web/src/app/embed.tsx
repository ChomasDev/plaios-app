import { useEffect } from "react";

import type { RuntimeComponentDto } from "../shared/types.js";
import { ChatView } from "../features/chat/chat-view.js";
import type { Conversations } from "../features/conversations/use-conversations.js";

/** `?embed`: the chat alone, for a host app (PLAIOS Desktop) that lists the conversations itself. */
export const EMBEDDED = new URLSearchParams(location.search).has("embed");

type HostMessage = { type: "plaios:open"; id: string } | { type: "plaios:new" };

/** The host opens a conversation with postMessage and reads the open one from the page title. */
export function EmbeddedChat({ components, conversations }: { components: RuntimeComponentDto[]; conversations: Conversations }) {
  const { select, startNew, currentId } = conversations;
  useEffect(() => {
    const onMessage = ({ origin, data }: MessageEvent<HostMessage>) => {
      if (origin !== location.origin) return;
      if (data?.type === "plaios:open" && typeof data.id === "string") select(data.id);
      else if (data?.type === "plaios:new") startNew();
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [select, startNew]);
  useEffect(() => { document.title = currentId; }, [currentId]);
  return <main className="relative min-h-0 flex-1 overflow-hidden"><ChatView components={components} conversations={conversations} /></main>;
}
