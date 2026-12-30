import type { HomeAnswer, HomeEntry } from "@plaios/core/domain";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";

import { postJson, requestJson } from "../../shared/api.js";

const KEY = ["home"];

const keyOf = ({ instanceId, id }: Pick<HomeEntry, "instanceId" | "id">) => JSON.stringify([instanceId, id]);

/** What waits for the owner, what is new and what will happen, as the plugins tell it. */
export function useHome() {
  const client = useQueryClient();
  const [settled, setSettled] = useState<ReadonlySet<string>>(new Set());
  const [failed, setFailed] = useState<string>();
  const query = useQuery({
    queryKey: KEY,
    queryFn: ({ signal }) => requestJson<HomeEntry[]>("/api/home", { signal }),
    refetchInterval: 30_000,
    retry: 1,
  });

  /** The item shows as done at once, and leaves with the next answer from its plugin. */
  const settle = async (entry: HomeEntry, choice?: string): Promise<boolean> => {
    const key = keyOf(entry);
    const mark = (done: boolean) => setSettled((current) => {
      const next = new Set(current);
      if (done) next.add(key);
      else next.delete(key);

      return next;
    });

    setFailed(undefined);
    mark(true);
    try {
      const answer: HomeAnswer = { instanceId: entry.instanceId, id: entry.id, ...(choice === undefined ? {} : { choice }) };
      const { settled: accepted } = await postJson<{ settled: boolean }>("/api/home/settle", answer);
      if (!accepted) setFailed(key);
      await client.invalidateQueries({ queryKey: KEY });
      void client.invalidateQueries({ queryKey: ["component-data", entry.instanceId] });

      return accepted;
    } catch {
      setFailed(key);

      return false;
    } finally {
      mark(false);
    }
  };

  const refresh = useCallback(() => void client.invalidateQueries({ queryKey: KEY }), [client]);
  const items = query.data ?? [];

  return {
    ready: !query.isPending,
    isError: query.isError,
    todo: items.filter(({ kind }) => kind === "todo"),
    news: items.filter(({ kind, ...entry }) => kind === "news" && !settled.has(keyOf(entry))),
    scheduled: items.filter(({ kind }) => kind === "scheduled").sort((a, b) => (a.at ?? "").localeCompare(b.at ?? "")),
    isSettled: (entry: HomeEntry) => settled.has(keyOf(entry)),
    hasFailed: (entry: HomeEntry) => failed === keyOf(entry),
    keyOf,
    settle,
    refresh,
  };
}

export type Home = ReturnType<typeof useHome>;

/** An answer given anywhere, also on the Approvals page, starts a turn in the conversation that was waiting. */
export function useAnswersInChat({ todo }: Home, refreshConversations: () => Promise<void>): void {
  const waiting = todo.map(({ id }) => id).join();
  useEffect(() => { void refreshConversations().catch(() => undefined); }, [waiting, refreshConversations]);
}
