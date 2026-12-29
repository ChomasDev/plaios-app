import type { ChatStep } from "./types.js";

/** What the agents are doing, on every channel. Timestamps are ISO UTC and all text is plain text. */
export interface AgentActivityDto {
  /** Newest first. */
  runs: AgentGroupDto[];
}

/** `stopped` means the owner ended it; `failed` that it broke. */
export type AgentStatus = "running" | "done" | "failed" | "stopped";

/** The action in progress, or the last one of a finished agent. */
export type AgentDoing = Pick<ChatStep, "kind" | "label" | "detail" | "status">;

interface AgentDto {
  id: string;
  title: string;
  status: AgentStatus;
  startedAt: string;
  endedAt?: string;
  toolCalls: number;
  doing?: AgentDoing;
}

/** One request being worked on, with the sub-agents it started. */
export interface AgentGroupDto extends AgentDto {
  channel: string;
  /** The web conversation it belongs to, when it started there. */
  sessionId?: string;
  /** Written by someone who is not the owner. */
  guest?: true;
  plan?: { done: number; total: number };
  agents: AgentDto[];
}

/** The same request with everything needed to follow it. */
export interface AgentDetailDto extends AgentGroupDto {
  question: string;
  answer?: string;
  error?: string;
  steps: ChatStep[];
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  estimatedTokens?: boolean;
}
