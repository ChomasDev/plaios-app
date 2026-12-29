import { formatDate } from "../../../shared/format.js";
import { channelName } from "../../agents/channels.js";
import type { Conversation } from "../../conversations/use-conversations.js";

export function ConversationDivider({ conversation: { startedAt, channel } }: { conversation: Conversation }) {
  return <p className="flex items-center gap-4 text-xs text-muted-foreground">
    <span className="h-px flex-1 bg-border" />
    {channel ? `${channelName(channel)}, ` : null}{formatDate(startedAt)}
    <span className="h-px flex-1 bg-border" />
  </p>;
}
