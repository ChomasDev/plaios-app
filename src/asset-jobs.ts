import { AsyncLocalStorage } from "node:async_hooks";
import type { AssetJobs } from "@plaios/core/domain";

import { memoryUserId } from "./agent-memory-context.js";
import { turns, type TurnScope } from "./turn-scope.js";

interface Grant {
  component: AbortSignal;
  signal: AbortSignal;
  turn?: TurnScope;
}

const jobs = new AsyncLocalStorage<Grant>();
const concurrency = 32;

/** The turn is never cleared or replaced. Only these two data ports consult the extra grant. */
export function ownerAccess(ownerId: string, component: AbortSignal): () => void {
  return () => {
    component.throwIfAborted();

    const turn = turns.getStore();
    const grant = jobs.getStore();
    const authorized = grant?.component === component && grant.turn === turn;
    if (authorized) grant.signal.throwIfAborted();

    if ((turn?.finished && !authorized) || memoryUserId(turn?.origin ?? { userId: ownerId }) !== ownerId) {
      throw new Error("Owner access required");
    }
  };
}

export function assetJobs(ownerId: string, component: AbortSignal): AssetJobs {
  const check = ownerAccess(ownerId, component);
  const running = new Set<AbortController>();

  return Object.freeze({
    async run(work: (signal: AbortSignal) => Promise<void>) {
      check();

      const turn = turns.getStore();
      if (turn?.finished || jobs.getStore()) throw new Error("Start media work from an active owner request");
      if (running.size >= concurrency) throw new Error("Too many concurrent media jobs");

      const controller = new AbortController();
      const signal = AbortSignal.any([component, controller.signal]);
      running.add(controller);

      try {
        await jobs.run({ turn, signal, component }, () => work(signal));
        signal.throwIfAborted();
      } finally {
        controller.abort();
        running.delete(controller);
      }
    },
  });
}
