import { AsyncLocalStorage } from "node:async_hooks";
import type {
  MainContext,
  MainContributor,
  MainDirectory,
  MainEntry,
  MainSummary,
} from "@plaios/core/domain";
import { z } from "zod";
import { memoryUserId } from "./agent-memory-context.js";
import { turns } from "./turn-scope.js";

interface Source {
  instanceId: string;
  contributor: MainContributor;
  lifetime?: AbortSignal;
}

const TIMEOUT_MS = 1_500;
const CONCURRENCY = 6;
const label = z.string().trim().min(1).max(160);
const summary = z.object({
  title: label,
  icon: z.string().regex(/^[a-z][a-z0-9-]{0,47}$/).optional().catch(undefined),
  description: z.string().max(800).optional(),
  status: z.enum(["ok", "attention", "idle", "busy"]).optional(),
  metrics: z.array(z.object({
    label,
    value: z.union([z.number(), z.string().max(160)]),
  })).max(32).optional(),
  items: z.array(z.object({
    id: z.string().min(1).max(512),
    title: z.string().max(512),
    detail: z.string().max(1_024).optional(),
    time: z.object({
      at: z.iso.datetime({ offset: true }).refine((value) => Number.isFinite(Date.parse(value))),
      label: label.optional(),
    }).optional().catch(undefined),
    status: z.string().max(80).optional(),
  })).max(100).optional(),
});

export function contributesToMain(value: unknown): value is MainContributor {
  return Boolean(value && typeof (value as MainContributor).mainSummary === "function");
}

/** Only summaries are shared. Do not warm up heavy or privileged management bridges. */
export class MainRegistry implements MainDirectory {
  private readonly collecting = new AsyncLocalStorage<boolean>();
  private readonly pending = new WeakMap<MainContributor, Map<string, Promise<MainSummary>>>();

  constructor(
    private readonly sources: () => readonly Source[],
    private readonly owner: () => string | undefined,
  ) {}

  forComponent(instanceId: string, lifetime?: AbortSignal): MainDirectory {
    return Object.freeze({
      summaries: async (context: MainContext) => {
        lifetime?.throwIfAborted();
        const turn = turns.getStore();
        if (turn && (turn.finished || turn.origin.guest || turn.origin.metadata?.guest || turn.origin.userId !== context.userId)) {
          return [];
        }

        return this.summaries({ ...context, signal: lifetime && context.signal
          ? AbortSignal.any([lifetime, context.signal])
          : lifetime ?? context.signal }, instanceId);
      },
    });
  }

  async summaries(context: MainContext, exclude?: string): Promise<MainEntry[]> {
    // A summary may use its own data, never another directory pass, even across await boundaries.
    if (this.collecting.getStore() || !memoryUserId(context) || context.userId !== this.owner()) return [];

    const sources = this.sources().filter((source) => source.instanceId !== exclude);
    const entries: MainEntry[] = [];
    let cursor = 0;

    const worker = async () => {
      while (cursor < sources.length && !context.signal?.aborted) {
        const index = cursor++;
        const source = sources[index]!;
        const result = await this.read(source, context.userId, context.locale === "it" ? "it" : undefined);

        entries[index] = { instanceId: source.instanceId, summary: structuredClone(result) };
      }
    };

    await Promise.all(Array.from({ length: Math.min(sources.length, CONCURRENCY) }, worker));

    return context.signal?.aborted || context.userId !== this.owner() ? [] : entries;
  }

  private read(source: Source, userId: string, locale?: string): Promise<MainSummary> {
    const key = JSON.stringify([userId, source.instanceId, locale]);
    const pending = this.pending.get(source.contributor) ?? new Map<string, Promise<MainSummary>>();
    const reading = pending.get(key);
    if (reading) return reading;

    const request = this.collecting.run(true, () => readSummary(source, userId, locale))
      .finally(() => pending.delete(key));
    pending.set(key, request);
    this.pending.set(source.contributor, pending);

    return request;
  }
}

async function readSummary({ instanceId, contributor, lifetime }: Source, userId: string, locale?: string): Promise<MainSummary> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const signal = lifetime ? AbortSignal.any([controller.signal, lifetime]) : controller.signal;
    signal.throwIfAborted();
    const timeout = new Promise<never>((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
    const data = await Promise.race([contributor.mainSummary({ userId, signal, locale }), timeout]);
    const result = summary.parse(data);

    return {
      ...result,
      metrics: result.metrics?.slice(0, 6),
      items: result.items?.slice(0, 8),
    };
  } catch {
    return {
      title: instanceId,
      status: "attention",
      description: locale === "it" ? "Riepilogo non disponibile. Apri il pannello per controllare lo stato."
        : "Summary unavailable. Open the component to check its status.",
    };
  } finally {
    clearTimeout(timer);
  }
}
