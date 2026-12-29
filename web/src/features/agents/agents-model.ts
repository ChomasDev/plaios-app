import type { AgentGroupDto, AgentStatus, ConversationStatus, ConversationSummaryDto } from "../../shared/types.js";
import type { Face } from "../../shared/ui/avatar.js";

/** `unread` finished without the owner looking at it yet, so it stays in sight. */
export type AgentState = "work" | "wait" | "unread" | "fail" | "done";

export interface AgentEntry {
  /** What the address names: the conversation for the web chat, the single request for every other channel. */
  id: string;
  title: string;
  state: AgentState;
  startedAt: string;
  endedAt?: string;
  /** Absent for the first moments of a new request, and for a conversation that waits since before a restart. */
  run?: AgentGroupDto;
  sessionId?: string;
}

/** The part of a conversation the list needs; `streamingSince` is set while an answer arrives in this browser. */
export interface AgentConversation extends Pick<ConversationSummaryDto, "id" | "title" | "updatedAt"> {
  status: ConversationStatus | null;
  streamingSince?: number;
}

export interface AgentLists { active: AgentEntry[]; finished: AgentEntry[] }

/** An old unanswered question is history, not something an agent still waits for. */
const WAIT_MS = 6 * 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
const ORDER: Record<AgentState, number> = { wait: 0, work: 1, fail: 2, unread: 2, done: 3 };

export function agentsOf(runs: readonly AgentGroupDto[], conversations: readonly AgentConversation[], now: number): AgentLists {
  const known = new Map(conversations.map((item) => [item.id, item]));
  const entries = new Map<string, AgentEntry>();

  // Newest first: a conversation is one agent, however many requests it had.
  for (const run of runs) {
    const id = run.sessionId ?? run.id;
    if (!entries.has(id)) entries.set(id, entryOf(run, known.get(id)));
  }

  for (const conversation of conversations) {
    const entry = entries.get(conversation.id);
    const waits = conversation.status === "awaiting-input" && now - Date.parse(conversation.updatedAt) < WAIT_MS;

    if (conversation.streamingSince !== undefined && entry?.state !== "work") {
      entries.set(conversation.id, fresh(conversation, "work", new Date(conversation.streamingSince).toISOString()));
    } else if (!entry && waits) {
      entries.set(conversation.id, fresh(conversation, "wait", conversation.updatedAt));
    }
  }

  const all = [...entries.values()].sort((a, b) => ORDER[a.state] - ORDER[b.state] || b.startedAt.localeCompare(a.startedAt));
  // A failure in a conversation nobody opened yet is still news. Elsewhere the channel already told it.
  const isActive = ({ id, state }: AgentEntry) => state === "fail" ? known.get(id)?.status === "failed" : state !== "done";
  const isRecent = ({ endedAt }: AgentEntry) => now - Date.parse(endedAt ?? "") < DAY_MS;

  return {
    active: all.filter(isActive),
    finished: all.filter((entry) => !isActive(entry) && isRecent(entry)),
  };
}

function entryOf(run: AgentGroupDto, conversation?: AgentConversation): AgentEntry {
  return {
    id: run.sessionId ?? run.id,
    title: conversation?.title || run.title,
    state: stateOf(run.status, conversation?.status),
    startedAt: run.startedAt,
    endedAt: run.endedAt,
    run,
    sessionId: run.sessionId,
  };
}

function fresh(conversation: AgentConversation, state: AgentState, startedAt: string): AgentEntry {
  return { id: conversation.id, title: conversation.title, state, startedAt, sessionId: conversation.id };
}

function stateOf(run: AgentStatus, conversation?: ConversationStatus | null): AgentState {
  if (run === "running") return "work";
  if (conversation === "awaiting-input") return "wait";
  if (run === "failed") return "fail";

  return conversation === "completed" ? "unread" : "done";
}

export const faceOf = (state: AgentState): Face => state === "unread" || state === "done" ? "rest" : state;

export const childState = (status: AgentStatus): AgentState => status === "running" ? "work" : status === "failed" ? "fail" : "done";

const COUNTS = ["nessun", "un", "due", "tre", "quattro", "cinque", "sei", "sette", "otto", "nove"];

/** The home's first line: who is working, and what is left to the owner. */
export function headline(working: number, todo: number): string {
  const agents = `${COUNTS[working] ?? working} agent${working === 1 || working === 0 ? "e" : "i"} al lavoro`;
  const things = todo === 0 ? "niente da fare per te" : todo === 1 ? "una cosa da fare" : `${COUNTS[todo] ?? todo} cose da fare`;
  const text = working ? `${agents}, ${things}` : `${things}, ${agents}`;

  return text.charAt(0).toUpperCase() + text.slice(1);
}
