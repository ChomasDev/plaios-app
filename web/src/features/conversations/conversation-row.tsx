import { cn } from "@plaios/microfrontend";
import { AudioLines } from "lucide-react";

import { formatAgo } from "../../shared/format.js";
import type { ConversationStatus } from "../../shared/types.js";
import { Avatar, type Face } from "../../shared/ui/avatar.js";
import { channelName } from "../agents/channels.js";
import { conversationStatus, type Conversation } from "./use-conversations.js";

const STATES: Record<ConversationStatus, { label: string; face: Face; className: string }> = {
  working: { label: "Al lavoro", face: "work", className: "text-primary" },
  "awaiting-input": { label: "Aspetta una tua risposta", face: "wait", className: "text-warning" },
  failed: { label: "Non riuscita", face: "fail", className: "text-destructive" },
  completed: { label: "Da leggere", face: "rest", className: "text-primary" },
};

export function ConversationRow({ conversation, current, onPick }: { conversation: Conversation; current: boolean; onPick(): void }) {
  const { title, turnCount, updatedAt, channel } = conversation;
  const status = conversationStatus(conversation);
  const state = status ? STATES[status] : undefined;

  return <li>
    <button
      type="button"
      onClick={onPick}
      aria-current={current ? "true" : undefined}
      className="-mx-2.5 flex w-[calc(100%+20px)] items-center gap-3.5 rounded-[14px] px-2.5 py-[9px] text-left transition-colors hover:bg-foreground/5 aria-[current]:bg-foreground/[.09]"
    >
      <Avatar name={title || "Senza titolo"} face={state?.face} size={36} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-[550]">{title || "Senza titolo"}</span>
        <span className="block truncate text-sm text-muted-foreground">
          {state ? <span className={cn("font-[550]", state.className)}>{state.label}, </span> : null}
          {channel ? <><AudioLines aria-hidden className="mr-1 inline size-3.5 align-[-2px]" />{channelName(channel)}, </> : null}
          {turnCount === 1 ? "1 messaggio" : `${turnCount} messaggi`}
        </span>
      </span>
      <time dateTime={updatedAt} className="shrink-0 text-sm text-muted-foreground max-sm:hidden">{formatAgo(updatedAt)}</time>
    </button>
  </li>;
}
