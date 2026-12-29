import { useCallback, useEffect } from "react";

import type { ChatAttachmentDto } from "../../shared/types.js";
import { settled, type Conversations, type Turn } from "../conversations/use-conversations.js";
import { resumeAnswer, streamAnswer } from "./stream-answer.js";

/** Sends a message to a conversation and follows its answer. Several conversations can answer at once. */
export function useSend({ conversations, addTurn, patchTurn, refresh, followed }: Conversations) {
  const send = useCallback(async (conversationId: string, question: string, attachments: ChatAttachmentDto[] = []) => {
    const id = Date.now();
    followed.current.add(id);
    const patch = (fields: Partial<Turn>) => patchTurn(conversationId, id, fields);
    addTurn(conversationId, { id, question, ...(attachments.length ? { attachments } : {}), components: [], streaming: true });
    try {
      await streamAnswer(question, conversationId, id, patch, attachments);
    } catch (error) {
      patch({ error: messageOf(error), streaming: false, endedAt: new Date().toISOString() });
    } finally {
      // The server decides the conversation's status (answered, or waiting for the user).
      void refresh().catch(() => undefined);
    }
  }, [addTurn, patchTurn, refresh, followed]);

  // Turns still streaming when the page was closed, or started in another browser, keep running on the server: follow them.
  useEffect(() => {
    for (const conversation of conversations) {
      for (const turn of conversation.turns) {
        if (!turn.streaming || followed.current.has(turn.id)) continue;
        followed.current.add(turn.id);
        const patch = (fields: Partial<Turn>) => patchTurn(conversation.id, turn.id, fields);
        resumeAnswer(turn.id, patch)
          .then((found) => { if (!found) patch(settled(turn)); })
          .catch((error: unknown) => patch({ error: messageOf(error), streaming: false }));
      }
    }
  }, [conversations, patchTurn, followed]);

  return send;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
