import type { HomeAnswer, HomeContext, HomeContributor, HomeEntry, HomeOverviewEntry } from "@plaios/core/domain";
import { z } from "zod";

import { memoryUserId } from "./agent-memory-context.js";
import { bounded } from "./canvas-directory.js";
import type { SeenNews } from "./seen-news.js";

interface Source {
  instanceId: string;
  contributor: HomeContributor;
}

const MAX_ITEMS = 50;
const id = z.string().min(1).max(512).refine((value) => value === value.trim() && !/\p{Cc}|\p{Cf}/u.test(value));
const label = z.string().trim().min(1).max(160);
const prompt = z.string().trim().min(1).max(4_096).optional();
const instant = z.iso.datetime({ offset: true }).optional().catch(undefined);
const url = z.url({ protocol: /^https$/ }).max(2_048).optional().catch(undefined);
const answer = z.object({ instanceId: id, id, choice: id.optional() }).strict();
const item = z.object({
  id,
  kind: z.enum(["todo", "news", "scheduled"]),
  title: z.string().trim().min(1).max(512),
  detail: z.string().max(1_024).optional(),
  code: z.string().min(1).max(4_096).optional(),
  at: instant,
  choices: z.array(z.object({ id, label, prompt })).min(1).max(4).optional(),
  prompt,
  url,
  // It ends up in an address, so only an encoded query passes.
  page: z.string().max(512).regex(/^[\w.~%=&+-]+$/).optional().catch(undefined),
});
const overview = z.object({
  title: z.string().trim().min(1).max(80),
  value: z.string().trim().min(1).max(80).optional(),
  detail: z.string().max(240).optional(),
  trend: z.array(z.object({ label: z.string().max(80), value: z.number().nonnegative(), text: z.string().max(160) })).max(60).optional(),
  items: z.array(z.object({
    id,
    title: label,
    detail: z.string().max(240).optional(),
    status: z.enum(["ok", "attention", "idle"]).optional(),
    at: instant,
    url,
  })).max(20).optional(),
});

export function contributesToHome(value: unknown): value is HomeContributor {
  return Boolean(value && typeof (value as HomeContributor).homeItems === "function");
}

/** The home can only show what a component offers, and answer an item it is offering right now. */
export class HomeRegistry {
  constructor(
    private readonly sources: () => readonly Source[],
    private readonly owner: () => string | undefined,
    private readonly seen: SeenNews,
  ) {}

  async items(context: HomeContext): Promise<HomeEntry[]> {
    if (!this.authorized(context)) return [];

    const entries = await Promise.all(this.sources().map((source) => this.read(source, context)));
    const unseen = await this.seen.unseen(entries.flat());

    return this.authorized(context) ? unseen : [];
  }

  /** What each component keeps in sight, whatever happened to its items. */
  async overview(context: HomeContext): Promise<HomeOverviewEntry[]> {
    if (!this.authorized(context)) return [];

    const entries = await Promise.all(this.sources().map(async ({ instanceId, contributor }) => {
      if (typeof contributor.homeOverview !== "function") return [];

      const parsed = overview.safeParse(await bounded(context, (ctx) => contributor.homeOverview!(ctx)));
      return parsed.success ? [{ ...parsed.data, instanceId }] : [];
    }));

    return this.authorized(context) ? entries.flat() : [];
  }

  async settle(context: HomeContext, target: HomeAnswer): Promise<boolean> {
    if (!this.authorized(context) || !answer.safeParse(target).success) return false;

    const source = this.sources().find(({ instanceId }) => instanceId === target.instanceId);
    if (!source) return false;

    const offered = (await this.read(source, context)).find((entry) => entry.id === target.id);
    if (!offered?.settleable || !this.authorized(context)) return false;

    if (offered.kind === "news") return this.seen.add(offered);

    const choices = offered.choices?.map((choice) => choice.id);
    if (choices ? !choices.includes(target.choice ?? "") : target.choice !== undefined) return false;

    return await bounded(context, (ctx) => source.contributor.settleHomeItem!(ctx, target.id, target.choice)) === true;
  }

  private async read({ instanceId, contributor }: Source, context: HomeContext): Promise<HomeEntry[]> {
    const items = await bounded(context, (ctx) => contributor.homeItems(ctx));
    if (!Array.isArray(items)) return [];

    const settleable = {
      todo: typeof contributor.settleHomeItem === "function",
      news: this.seen.available,
      scheduled: false,
    };
    const valid = new Map<string, HomeEntry>();

    for (const candidate of items.slice(0, MAX_ITEMS)) {
      const parsed = item.safeParse(candidate);
      if (!parsed.success || valid.has(parsed.data.id)) continue;

      valid.set(parsed.data.id, { ...parsed.data, instanceId, settleable: settleable[parsed.data.kind] });
    }

    return [...valid.values()];
  }

  private authorized(context: HomeContext): boolean {
    return !context.signal?.aborted && !!memoryUserId(context) && context.userId === this.owner();
  }
}
