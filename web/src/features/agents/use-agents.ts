import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";

import { postJson, requestJson } from "../../shared/api.js";
import type { AgentActivityDto, AgentDetailDto } from "../../shared/types.js";
import type { Conversations } from "../conversations/use-conversations.js";
import { agentsOf, type AgentLists } from "./agents-model.js";

const WORKING_MS = 1_500;
const QUIET_MS = 5_000;

/** Every agent at work or just finished, on any channel. Polls faster while something is moving. */
export function useAgents({ conversations }: Conversations): AgentLists & { ready: boolean } {
  const { data, isPending } = useQuery({
    queryKey: ["agents"],
    queryFn: ({ signal }) => requestJson<AgentActivityDto>("/api/agents", { signal }),
    refetchInterval: ({ state }) => state.data?.runs.some(({ status }) => status === "running") ? WORKING_MS : QUIET_MS,
    staleTime: 0,
  });

  const lists = useMemo(() => agentsOf(data?.runs ?? [], conversations.map((item) => ({
    ...item,
    streamingSince: item.turns.find(({ streaming }) => streaming)?.id,
  })), Date.now()), [data, conversations]);

  return { ...lists, ready: !isPending };
}

/** One request with all its steps. `live` keeps asking until it ends. */
export function useAgentDetail(id: string | undefined, live: boolean) {
  return useQuery({
    queryKey: ["agents", id],
    queryFn: ({ signal }) => requestJson<AgentDetailDto>(`/api/agents/item?id=${encodeURIComponent(id!)}`, { signal }),
    enabled: id !== undefined,
    refetchInterval: live ? WORKING_MS : false,
    staleTime: 0,
    retry: false,
  });
}

/** Stops a whole request, or one of its sub-agents. */
export function useStopAgent() {
  const client = useQueryClient();

  return async (id: string, agentId?: string): Promise<void> => {
    await postJson("/api/agents/stop", { id, agentId });
    await client.invalidateQueries({ queryKey: ["agents"] });
  };
}
