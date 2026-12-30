import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type {
  EventBus,
  EventInput,
  InputMessage,
  ModelUsage,
  TurnModelUsage,
  TurnTrace,
} from "@plaios/core/domain";

import type { AgentRunDto } from "./types.js";

export const turns = new AsyncLocalStorage<TurnScope>();

// Leave space for the turn envelope on transports with a 16 KiB payload limit.
const MAX_NAMED_MODELS = 32;

/** Correlate nested tool calls without trusting identities supplied to a tool by a model. */
export class TurnScope {
  readonly id = randomUUID();
  readonly started = Date.now();
  readonly run: AgentRunDto;
  readonly tools: TurnTrace["tools"][number][] = [];
  readonly origin: InputMessage;
  readonly directReads = new Set<string>();
  /** Aborted when the owner stops this turn from the UI. */
  readonly stop = new AbortController();
  answer?: string;
  /** What the owner already approved for this request, and how it went. */
  approved: readonly string[] = [];
  finished = false;
  private readonly unreported = new Set<{ model: string }>();
  private readonly models = new Map<string, TurnModelUsage>();
  private readonly unpriced = new Set<string>();

  constructor(message: InputMessage) {
    this.origin = structuredClone(message);
    this.run = {
      at: new Date(this.started).toISOString(),
      channel: message.channel,
      capabilityIds: [],
      durationMs: 0,
      model: "none",
      modelTier: "local",
      contextMs: 0,
      routeMs: 0,
      modelCalls: 0,
      toolCalls: 0,
      estimatedTokens: false,
      ok: true,
    };
  }

  firstToken = (): void => {
    this.run.firstTokenMs ??= Date.now() - this.started;
  };

  /** A provider may only report tokens at the end of a stream, or not at all. */
  watchUsage(model: string): (usage: ModelUsage) => void {
    if (this.finished) return () => {};

    const call = { model };
    this.unreported.add(call);

    return (usage) => {
      if (!count(usage.calls)) return;

      this.unreported.delete(call);
      this.usage(usage);
    };
  }

  usage = (usage: ModelUsage): void => {
    if (this.finished || !count(usage.calls)) return;

    const run = this.run;
    const id = modelName(usage.model);
    const model = this.models.size >= MAX_NAMED_MODELS && !this.models.has(id) ? "unknown" : id;
    const row = this.models.get(model) ?? { model, calls: 0, estimated: false, incomplete: false };
    this.models.set(model, row);
    row.calls += usage.calls;
    row.incomplete ||= !count(usage.inputTokens) || !count(usage.outputTokens);
    row.estimated ||= usage.estimated !== false || row.incomplete;
    run.model = this.models.size === 1 ? model : "multiple";
    run.modelCalls = (run.modelCalls ?? 0) + usage.calls;
    run.estimatedTokens ||= row.estimated;

    // One report without a price leaves its model without one: a partial sum would look complete.
    if (!price(usage.costUsd)) {
      this.unpriced.add(model);
      delete row.costUsd;
    } else if (!this.unpriced.has(model)) {
      row.costUsd = (row.costUsd ?? 0) + usage.costUsd;
    }

    for (const key of ["inputTokens", "outputTokens"] as const) {
      const value = usage[key];
      if (!count(value)) continue;

      row[key] = (row[key] ?? 0) + value;
      run[key] = (run[key] ?? 0) + value;
    }
  };

  complete(bus?: EventBus): void {
    if (this.finished) return;

    for (const { model } of this.unreported) {
      this.usage({ model, calls: 1, estimated: true });
    }
    this.unreported.clear();
    this.finished = true;
    const run = this.run;
    run.durationMs = Date.now() - this.started;
    run.toolCalls = this.tools.length;
    if (this.models.size) run.modelUsage = [...this.models.values()];

    const metrics = {
      at: run.at,
      channel: run.channel,
      outputChannel: run.outputChannel,
      durationMs: run.durationMs,
      firstTokenMs: run.firstTokenMs,
      contextMs: run.contextMs,
      routeMs: run.routeMs,
      model: run.model,
      modelTier: run.modelTier,
      modelCalls: run.modelCalls,
      toolCalls: run.toolCalls,
      inputTokens: run.inputTokens,
      outputTokens: run.outputTokens,
      estimatedTokens: run.estimatedTokens,
      modelUsage: run.modelUsage?.map((row) => ({ ...row })),
      ok: run.ok,
    };
    const data = Object.fromEntries(Object.entries(metrics).filter(([, value]) => value !== undefined));

    publish(bus, {
      type: "turn.completed",
      userId: this.origin.guest || this.origin.metadata?.guest || this.origin.metadata?.anonymous ? undefined : this.origin.userId,
      correlationId: this.id,
      data,
    });
  }
}

function modelName(value: string): string {
  if (typeof value !== "string" || !/^[\w@][\w.:/@+-]{0,159}$/.test(value)) return "unknown";
  if (/(?:^|[/:])(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA|AIza)|:\/\//i.test(value)) return "unknown";

  return value;
}

function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function price(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/** Observers cannot keep the user's reply open or inherit a live turn's authority. */
export function publish(bus: EventBus | undefined, event: EventInput): void {
  if (!bus) return;

  turns.exit(() => {
    void Promise.resolve().then(() => bus.publish(event)).catch(() => {
      console.warn("[dynamic] Event delivery failed", event.type);
    });
  });
}
