import type {
  CanvasContext, CanvasContributor, CanvasDirectory, CanvasDismissal, CanvasEntry,
} from "@plaios/core/domain";
import { z } from "zod";
import { memoryUserId } from "./agent-memory-context.js";

interface Source {
  instanceId: string;
  contributor: CanvasContributor;
}

const TIMEOUT_MS = 1_500;
const CONCURRENCY = 6;
const MAX_SUGGESTIONS = 100;
const id = z.string().min(1).max(512).refine((value) => value === value.trim() && !/\p{Cc}|\p{Cf}/u.test(value));
const dismissal = z.object({ instanceId: id, id }).strict();
const suggestion = z.object({
  id,
  title: z.string().trim().min(1).max(512),
  prompt: z.string().trim().min(1).max(4_096),
  detail: z.string().max(512).optional(),
  minuteOfDay: z.number().int().min(0).max(1439),
  weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  timezone: z.string().min(1).max(100).refine((timeZone) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone });
      return true;
    } catch {
      return false;
    }
  }).optional(),
});

export function contributesToCanvas(value: unknown): value is CanvasContributor {
  return Boolean(value && typeof (value as CanvasContributor).canvasSuggestions === "function");
}

/** Canvas can request a public suggestion or dismiss an offered id, never invoke a management action. */
export class CanvasRegistry implements CanvasDirectory {
  constructor(
    private readonly sources: () => readonly Source[],
    private readonly owner: () => string | undefined,
  ) {}

  private authorized(context: CanvasContext): boolean {
    return !context.signal?.aborted && !!memoryUserId(context) && context.userId === this.owner();
  }

  async suggestions(context: CanvasContext): Promise<CanvasEntry[]> {
    if (!this.authorized(context)) return [];

    const sources = this.sources();
    const entries: CanvasEntry[][] = [];
    let cursor = 0;
    const worker = async () => {
      while (cursor < sources.length && this.authorized(context)) {
        const index = cursor++;
        entries[index] = await read(sources[index]!, context);
      }
    };

    await Promise.all(Array.from({ length: Math.min(sources.length, CONCURRENCY) }, worker));
    return this.authorized(context) ? entries.flat() : [];
  }

  async dismiss(context: CanvasContext, target: CanvasDismissal): Promise<boolean> {
    if (!this.authorized(context) || !dismissal.safeParse(target).success) return false;

    const source = this.sources().find(({ instanceId }) => instanceId === target.instanceId);
    if (typeof source?.contributor.dismissCanvasSuggestion !== "function") return false;

    const offered = await read(source, context);
    if (!this.authorized(context) || !offered.some((entry) => entry.id === target.id)) return false;

    return await bounded(context, (ctx) => source.contributor.dismissCanvasSuggestion!(ctx, target.id)) === true;
  }
}

async function read({ instanceId, contributor }: Source, context: CanvasContext): Promise<CanvasEntry[]> {
  const entries = await bounded(context, async (ctx) => {
    const results = await contributor.canvasSuggestions(ctx);
    if (!Array.isArray(results)) return [];

    const dismissible = typeof contributor.dismissCanvasSuggestion === "function";
    const seen = new Set<string>();
    const valid: CanvasEntry[] = [];

    for (const result of results.slice(0, MAX_SUGGESTIONS)) {
      const parsed = suggestion.safeParse(result);
      if (!parsed.success || seen.has(parsed.data.id)) continue;

      seen.add(parsed.data.id);
      valid.push({ ...parsed.data, instanceId, dismissible });
    }

    return valid;
  });
  return entries ?? [];
}

/** One unavailable or uncooperative component must not block other cards. */
async function bounded<T>(context: CanvasContext, work: (context: CanvasContext) => Promise<T>): Promise<T | undefined> {
  const controller = new AbortController();
  const signal = context.signal ? AbortSignal.any([controller.signal, context.signal]) : controller.signal;
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    signal.throwIfAborted();
    const cancelled = new Promise<undefined>((resolve) => {
      signal.addEventListener("abort", () => resolve(undefined), { once: true });
    });
    return await Promise.race([work({ userId: context.userId, signal }), cancelled]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}
