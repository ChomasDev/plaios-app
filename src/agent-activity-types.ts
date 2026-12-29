/** Private Main snapshots. Timestamps are ISO UTC and all displayed text is plain text. */
export interface AgentActivityDto {
  runs: AgentGroupDto[];
}

export interface AgentGroupDto {
  id: string;
  title: string;
  channel: string;
  startedAt: string;
  endedAt?: string;
  /** The parent can still be writing its final answer after every child has finished. */
  status: "running" | "done" | "failed" | "interrupted";
  agents: LiveAgentDto[];
}

export interface LiveAgentDto {
  id: string;
  title: string;
  status: "running" | "stopping" | "stopped" | "done" | "failed" | "interrupted";
  startedAt: string;
  endedAt?: string;
  report?: string;
  toolCalls: number;
  operations: AgentOperationDto[];
  inputTokens?: number;
  outputTokens?: number;
  estimatedTokens?: boolean;
  /** Incremental usage summed over this agent only. Omitted while pricing is incomplete. */
  estimatedCostUsd?: number;
}

export interface AgentOperationDto {
  label: string;
  status: "running" | "done" | "failed" | "interrupted";
  startedAt: string;
  endedAt?: string;
}
