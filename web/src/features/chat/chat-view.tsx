import { useCallback, type ReactNode } from "react";

import type { RuntimeComponentDto } from "../../shared/types.js";
import type { useApps } from "../apps/use-apps.js";
import type { Conversations, Turn } from "../conversations/use-conversations.js";
import { PendingApprovals } from "../home/pending-approvals.js";
import type { Home } from "../home/use-home.js";
import { ChatAgents } from "./chat-agents.js";
import { EarlierConversation } from "./earlier/earlier-conversation.js";
import { Peek } from "./earlier/peek.js";
import { ShowEarlierButton } from "./earlier/show-earlier-button.js";
import { useEarlier } from "./earlier/use-earlier.js";
import { TurnView } from "./turn-view.js";
import { useStickToBottom } from "./use-stick-to-bottom.js";

/** The current conversation on the whole page; the older ones unfold above it. */
export function ChatView({ components, conversations, home, apps, onSend }: {
  components: RuntimeComponentDto[];
  conversations: Conversations;
  home: Home;
  apps: ReturnType<typeof useApps>;
  onSend(text: string): void;
}) {
  const { currentId, turns } = conversations;
  const scroll = useStickToBottom(`${currentId}/${turns.at(-1)?.id ?? ""}`);
  const earlier = useEarlier(conversations, scroll.scrollRef, scroll.release);
  const { stick } = scroll;
  const ask = useCallback((text: string) => { stick(); onSend(text); }, [stick, onSend]);
  const renderTurns = (list: Turn[]) => list.map((turn) => <TurnView key={turn.id} turn={turn} components={components} onAsk={ask} />);

  return <div className="relative h-full">
    <div ref={scroll.scrollRef} onScroll={scroll.onScroll} onWheel={earlier.pull.onWheel} className="h-full overflow-y-auto overscroll-contain">
      <div ref={scroll.contentRef} className="mx-auto flex min-h-full w-full max-w-[768px] flex-col px-6 pt-2 pb-36">
        {earlier.next ? <ShowEarlierButton onClick={earlier.reveal} /> : null}
        {earlier.next ? <Peek conversation={earlier.next} height={earlier.pull.peekHeight} opacity={earlier.pull.peekOpacity}>{renderTurns(earlier.next.turns.slice(-2))}</Peek> : null}
        {earlier.revealed.map((conversation) => <EarlierConversation key={conversation.id} conversation={conversation}>{renderTurns(conversation.turns)}</EarlierConversation>)}
        {turns.length ? null : <Welcome />}
        <div key={currentId} className="space-y-10 py-8 empty:py-0">{renderTurns(turns)}</div>
        <PendingApprovals steps={turns.flatMap(({ steps }) => steps ?? [])} home={home} apps={apps} />
      </div>
    </div>
    <ChatAgents turns={turns} />
  </div>;
}

function Welcome(): ReactNode {
  return <div className="flex flex-1 flex-col justify-center pb-10">
    <h1 className="text-[26px] font-[650] tracking-[-0.028em] sm:text-[31px]">Cosa ti serve?</h1>
    <p className="mt-2 text-muted-foreground">Le app che l’agente usa per rispondere compaiono qui, insieme alla risposta.</p>
  </div>;
}
