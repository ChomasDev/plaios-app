import { memo } from "react";

import type { RuntimeComponentDto } from "../../shared/types.js";
import type { Turn } from "../conversations/use-conversations.js";
import { AssistantAnswer } from "./assistant-answer.js";
import { SentAttachments } from "./attachments.js";
import { UserBubble } from "./user-bubble.js";

interface TurnViewProps {
  turn: Turn;
  components: RuntimeComponentDto[];
  onAsk(text: string): void;
  /** The title above already says the question. */
  hideQuestion?: boolean;
  keepOpen?: boolean;
}

/** One question and its answer. Turns keep their identity until patched, so finished turns never re-render. */
export const TurnView = memo(function TurnView({ turn, components, onAsk, hideQuestion, keepOpen }: TurnViewProps) {
  return <article className="space-y-5">
    {turn.attachments?.length ? <SentAttachments attachments={turn.attachments} /> : null}
    {turn.question && !hideQuestion ? <UserBubble text={turn.question} /> : null}
    <AssistantAnswer turn={turn} components={components} onAsk={onAsk} keepOpen={keepOpen} />
  </article>;
});
