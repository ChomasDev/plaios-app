import { randomUUID } from "node:crypto";
import type {
  AIProcessResult,
  AgentLoop,
  AgentLoopEventHandler,
  CapabilityCatalog,
  CapabilityResult,
  ContextProvider,
  EventBus,
  InputInterface,
  InputMessage,
  Memory,
  Orchestrator,
  OutputInterface,
} from "@plaios/core";

import { addProviderContext, recordTurn } from "./agent-context.js";
import { TurnScope, turns } from "./turn-scope.js";
import { ConversationHistory } from "./agent-conversation-history.js";
import { addDeliveryContext } from "./agent-delivery-context.js";
import { persistMemoryProposals } from "./agent-memory-proposals.js";
import { CONVERSATIONS_ID } from "./conversations-capability.js";
import { approvalText, continuation, withResult, type HeldCall } from "./held-calls.js";
import { PLAN_ID } from "./plan.js";
import { SUBAGENTS_ID } from "./subagents.js";
import type { AgentRunDto } from "./types.js";

const INPUT_RESTART_DELAY_MS = 1_000;
const STOPPED = "Fermato.";
/** Tools of the host that every request of the owner can use. */
const HOST_TOOLS = [PLAN_ID, SUBAGENTS_ID, CONVERSATIONS_ID];

type Work = (message: InputMessage, turn: TurnScope) => Promise<void>;

export interface AgentRuntimeOptions {
  inputs: readonly InputInterface[];
  outputs: readonly OutputInterface[];
  memory: Memory;
  orchestrator: Orchestrator;
  agentLoop: AgentLoop;
  ownerId?: string;
  events?: EventBus;
  contextProviders?: readonly ContextProvider[];
  stream?: boolean;
  onTurn?: (turn: TurnScope) => void;
  onRun?: (run: AgentRunDto, turn: TurnScope) => void;
  onEvent?: AgentLoopEventHandler;
}

export class AgentRuntime {
  private listening = false;
  private running?: Promise<void>;
  private readonly deferred = new Set<Promise<void>>();
  private shutdown = new AbortController();
  private readonly sessions = new Map<string, Promise<void>>();
  private readonly history: ConversationHistory;

  constructor(private readonly options: AgentRuntimeOptions) {
    this.history = new ConversationHistory(options.memory);
  }

  start(): void {
    if (this.listening) return;
    this.listening = true;
    this.shutdown = new AbortController();
    const { signal } = this.shutdown;
    this.running = Promise.all(
      this.options.inputs.map((input) => {
        const channel = input.channel;
        return this.superviseInput(input, async (message) => {
          signal.throwIfAborted();
          if (message.channel !== channel) throw new Error("Input channel does not match its transport");

          await this.handle(message, (incoming, turn) => this.process(incoming, this.history, turn));
        });
      }),
    ).then(() => undefined).finally(() => {
      this.listening = false;
    });
    void this.running.catch((error: unknown) => {
      if (this.listening) console.error("[agent-os] Message runtime stopped:", error);
    });
  }

  async stop(): Promise<void> {
    if (!this.listening && !this.running) return;
    this.listening = false;
    this.shutdown.abort();
    const results = await Promise.allSettled([...new Set(this.options.inputs)].map((input) => input.stop()));
    await this.running?.catch(() => undefined);
    await Promise.allSettled(this.sessions.values());
    await Promise.allSettled(this.deferred);
    this.running = undefined;
    const errors = results.flatMap((result) => result.status === "rejected" ? [result.reason] : []);
    if (errors.length) throw new AggregateError(errors, "Failed to stop PLAIOS inputs");
  }

  /**
   * Runs a call the owner has just approved, then goes on with the request that was waiting for it.
   * `tools` still asks the gate, which spends the approval.
   */
  resume(held: HeldCall, tools: CapabilityCatalog): Promise<void> {
    const message: InputMessage = {
      ...held.message,
      id: randomUUID(),
      createdAt: new Date(),
      metadata: { ...held.message.metadata, originalText: approvalText(held) },
    };

    return this.handle(message, (incoming, turn) => this.processApproved(incoming, held, tools, turn));
  }

  /** Messages of one session run in order, so a follow-up ("spegnile") sees the previous answer. */
  private handle(message: InputMessage, work: Work): Promise<void> {
    const incoming = structuredClone(message);
    if (!incoming.guest && (incoming.metadata?.guest || incoming.metadata?.anonymous
      || (this.options.ownerId && !incoming.userId?.trim())
      || /^(guest|anon|anonymous|unknown)$/i.test(incoming.userId?.trim() ?? ""))) {
      incoming.guest = { instructions: "You are answering a guest. Do not access any private information." };
    }
    const key = JSON.stringify([incoming.channel, incoming.sessionId ?? incoming.id, incoming.userId, Boolean(incoming.guest)]);

    return this.inSession(key, () => {
      this.shutdown.signal.throwIfAborted();

      const turn = new TurnScope(incoming);
      return turns.run(turn, () => this.handleNow(incoming, work, turn));
    });
  }

  private inSession(sessionId: string, task: () => Promise<void>): Promise<void> {
    const previous = this.sessions.get(sessionId) ?? Promise.resolve();
    const current = previous.then(task);
    const settled = current.catch(() => undefined);
    this.sessions.set(sessionId, settled);
    void settled.then(() => {
      if (this.sessions.get(sessionId) === settled) this.sessions.delete(sessionId);
    });
    return current;
  }

  private async handleNow(message: InputMessage, work: Work, turn: TurnScope): Promise<void> {
    const { run } = turn;
    this.options.onTurn?.(turn);

    try {
      await work(message, turn);
    } catch (cause) {
      // Whatever the model or a tool threw when it was interrupted, the owner asked for it.
      const error = turn.stop.signal.aborted ? new Error(STOPPED, { cause }) : cause;
      run.ok = false;
      run.error = error instanceof Error ? error.message : String(error);
      throw error;
    } finally {
      turn.complete(this.options.events);
      this.options.onRun?.(run, turn);
    }
  }

  private async process(message: InputMessage, history: ConversationHistory, turn: TurnScope): Promise<void> {
    const { run } = turn;
    const signal = this.signalFor(turn);
    const owner = this.isOwner(message);

    if (message.metadata?.notificationOnly === true) {
      if (!owner || message.metadata.proactive !== true) throw new Error("Untrusted notification");

      const destination = this.options.outputs.find((output) =>
        !output.companion && output.channel === message.metadata?.preferredOutputChannel,
      );
      if (!destination) throw new Error("Notification output is unavailable");

      run.outputChannel = destination.channel;
      turn.firstToken();
      await destination.write(message.text);
      return;
    }

    if (message.guest) return this.processGuest(message, history, turn);

    const providers = this.providersFor(message);
    const contextualized = await history.contextualize(message);
    await history.rememberUser(contextualized);
    run.contextMs = Date.now() - turn.started;
    const confirmation = protocolRememberedReply(contextualized);
    if (confirmation) {
      const output = this.options.outputs.find(({ channel, companion }) => !companion && channel === message.channel)
        ?? this.options.outputs.find((candidate) => !candidate.companion);
      if (!output) throw new Error("Agent runtime requires at least one output");
      run.outputChannel = output.channel;
      turn.firstToken();
      await output.write(confirmation);
      await history.rememberAssistant(message, confirmation);
      return;
    }
    const outputs = this.options.outputs.filter((output) => !output.companion);
    const targets = outputs.map(({ channel, description }) => Object.freeze({ channel, description }));
    const routedAt = Date.now();
    const decision = await this.options.orchestrator.orchestrate(contextualized, targets, {
      signal,
      onEvent: this.options.onEvent,
    });

    run.routeMs = Date.now() - routedAt;
    run.outputChannel = decision.outputChannel;
    run.capabilityIds = [...decision.capabilityIds];
    const output = outputs.find(({ channel }) => channel === decision.outputChannel);
    if (!output) throw new Error("Orchestrator selected an unavailable output");

    await persistMemoryProposals(this.options.memory, message, decision.memoryProposals);

    let response: AIProcessResult;
    if (typeof decision.directText === "string") {
      response = { type: "text", text: decision.directText };
    } else {
      const collecting = Date.now();
      const enriched = decision.bypassModel || !providers.length
        ? contextualized
        : await addProviderContext(providers, message, contextualized);

      run.contextMs += Date.now() - collecting;
      run.modelTier = decision.bypassModel ? "direct" : (decision.modelTier ?? "standard");
      if (decision.bypassModel && decision.capabilityIds.length === 1 && !contextualized.metadata?.protocolTrigger) {
        turn.directReads.add(decision.capabilityIds[0]!);
      }

      response = await this.options.agentLoop.run(addDeliveryContext(enriched, output), {
        capabilityIds: decision.bypassModel
          ? decision.capabilityIds
          : [...HOST_TOOLS, ...decision.capabilityIds],
        stream: this.options.stream ?? true,
        bypassModel: decision.bypassModel,
        modelTier: decision.modelTier,
        signal,
        onUsage: turn.usage,
        onEvent: this.options.onEvent,
      });
    }

    const additional = (decision.additionalOutputs ?? []).map((route) => {
      const destination = outputs.find(({ channel }) => channel === route.outputChannel);
      if (!destination) throw new Error(`Orchestrator selected unavailable output "${route.outputChannel}"`);
      return { route, destination };
    });
    const responseOutputs = [
      output,
      ...additional.filter(({ route }) => route.content === "response").map(({ destination }) => destination),
    ];
    const text = await deliverResponse(response, responseOutputs, turn.firstToken, turn.stop.signal);
    turn.answer = text;
    await history.rememberAssistant(message, text);

    if (decision.deferMemoryProposal && this.options.orchestrator.proposeMemory) {
      const extract = this.options.orchestrator.proposeMemory.bind(this.options.orchestrator);
      const pending = turns.exit(() => Promise.resolve()
        .then(() => extract(contextualized, { signal: this.shutdown.signal }))
        .then((proposals) => persistMemoryProposals(this.options.memory, message, proposals))
        .catch(() => console.warn("[agent-os] Deferred memory extraction failed")));

      this.deferred.add(pending);
      void pending.finally(() => this.deferred.delete(pending));
    }

    if (providers.length) {
      await turns.exit(() => recordTurn(providers, message, text, { runId: turn.id, tools: turn.tools }));
    }

    for (const { route, destination } of additional) {
      if (route.content === "text" && route.text !== undefined) await destination.write(route.text);
    }
  }

  /**
   * A message from someone who is not the owner: no orchestrator, no recalled memories, no host
   * tools (plan, sub-agents, past conversations), no memory extraction. The reply goes back to the
   * channel it came from, and the agent may only use the capabilities the input allowed.
   */
  private async processGuest(message: InputMessage, history: ConversationHistory, turn: TurnScope): Promise<void> {
    const { run } = turn;
    const signal = this.signalFor(turn);
    const output = this.options.outputs.find(({ channel, companion }) => !companion && channel === message.channel);
    if (!output) throw new Error(`Guest message from "${message.channel}" has no output on the same channel`);
    const contextualized = await history.contextualize(message);
    await history.rememberUser(contextualized);
    const capabilityIds = [...new Set(message.guest?.capabilityIds ?? [])];
    run.outputChannel = output.channel;
    run.capabilityIds = capabilityIds;
    run.modelTier = "standard";
    run.contextMs = Date.now() - turn.started;
    const response = await this.options.agentLoop.run(addDeliveryContext(contextualized, output), {
      capabilityIds,
      stream: this.options.stream ?? true,
      bypassModel: false,
      onUsage: turn.usage,
      signal,
      onEvent: this.options.onEvent,
    });
    const text = await deliverResponse(response, [output], turn.firstToken, turn.stop.signal);
    turn.answer = text;
    await history.rememberAssistant(message, text);
  }

  /** No orchestrator: where to answer and which tools to use were decided when the request arrived. */
  private async processApproved(
    message: InputMessage,
    held: HeldCall,
    tools: CapabilityCatalog,
    turn: TurnScope,
  ): Promise<void> {
    const { run } = turn;
    const signal = this.signalFor(turn);
    const output = this.options.outputs.find(({ channel, companion }) => !companion && channel === held.outputChannel);
    if (!output) throw new Error(`Output "${held.outputChannel}" is unavailable`);

    const isEconomy = held.modelTier === "economy";
    run.outputChannel = output.channel;
    run.capabilityIds = [...held.capabilityIds];
    run.modelTier = isEconomy ? "economy" : "standard";
    turn.approved = withResult(held, await this.runApproved(held, tools, signal));

    const providers = this.providersFor(message);
    const contextualized = await this.history.contextualize(message);
    await this.history.rememberUser(contextualized);
    const enriched = providers.length ? await addProviderContext(providers, message, contextualized) : contextualized;
    const briefed = { ...enriched, text: continuation(enriched.text, turn.approved) };
    const response = await this.options.agentLoop.run(addDeliveryContext(briefed, output), {
      capabilityIds: [...HOST_TOOLS, ...held.capabilityIds],
      stream: this.options.stream ?? true,
      bypassModel: false,
      ...(isEconomy ? { modelTier: "economy" as const } : {}),
      signal,
      onUsage: turn.usage,
      onEvent: this.options.onEvent,
    });
    const text = await deliverResponse(response, [output], turn.firstToken, turn.stop.signal);
    turn.answer = text;
    await this.history.rememberAssistant(message, text);

    if (providers.length) {
      await turns.exit(() => recordTurn(providers, message, text, { runId: turn.id, tools: turn.tools }));
    }
  }

  /** Shows the call as a step of the answer, like the ones the model makes. */
  private async runApproved(
    { capabilityId, version, tool, input }: HeldCall,
    tools: CapabilityCatalog,
    signal: AbortSignal,
  ): Promise<CapabilityResult> {
    const call = { runId: `approved-${randomUUID()}`, callId: randomUUID(), capability: tool };
    await this.options.onEvent?.({ ...call, type: "capability.started", at: new Date(), arguments: input });

    let result: CapabilityResult;

    try {
      const capability = await tools.get(capabilityId, version);
      result = await capability?.execute(input, { ...call, startedAt: new Date(), signal })
        ?? failed("TOOL_CHANGED", "This tool was updated or removed after the request. Ask for the action again.");
    } catch (error) {
      result = failed("EXECUTION_FAILED", error instanceof Error ? error.message : String(error));
    }

    await this.options.onEvent?.({ ...call, type: "capability.completed", at: new Date(), result });

    return result;
  }

  private isOwner({ userId, guest, metadata }: InputMessage): boolean {
    return Boolean(this.options.ownerId && userId === this.options.ownerId && !guest && !metadata?.guest);
  }

  private providersFor(message: InputMessage): readonly ContextProvider[] {
    return this.isOwner(message) && !message.metadata?.proactive ? this.options.contextProviders ?? [] : [];
  }

  private signalFor(turn: TurnScope): AbortSignal {
    return AbortSignal.any([this.shutdown.signal, turn.stop.signal]);
  }

  private async superviseInput(input: InputInterface, listener: (message: InputMessage) => Promise<void>): Promise<void> {
    while (this.listening) {
      try {
        await input.start(listener);
        return;
      } catch (error) {
        if (!this.listening) return;
        console.error(`[agent-os] Input "${input.channel}" failed; restarting in ${INPUT_RESTART_DELAY_MS}ms:`, error);
        await input.stop().catch((stopError: unknown) => console.error(`[agent-os] Input "${input.channel}" cleanup failed:`, stopError));
        await new Promise((resolve) => setTimeout(resolve, INPUT_RESTART_DELAY_MS));
      }
    }
  }
}

function failed(code: string, message: string): CapabilityResult {
  return { success: false, error: { code, message, retryable: false } };
}

async function deliverResponse(
  response: AIProcessResult,
  outputs: readonly OutputInterface[],
  first: () => void,
  signal: AbortSignal,
): Promise<string> {
  signal.throwIfAborted();

  if (response.type === "text") {
    first();
    for (const output of outputs) await output.write(response.text);
    return response.text;
  }
  if (outputs.length > 1) {
    let text = "";
    for await (const chunk of response.stream) {
      signal.throwIfAborted();
      if (chunk && !text) first();
      text += chunk;
    }
    for (const output of outputs) await output.write(text);
    return text;
  }
  const chunks: string[] = [];
  await outputs[0]!.write(capture(response.stream, chunks, first, signal));
  return chunks.join("");
}

async function* capture(
  stream: AsyncIterable<string>,
  chunks: string[],
  first: () => void,
  signal: AbortSignal,
): AsyncGenerator<string> {
  for await (const chunk of stream) {
    signal.throwIfAborted();
    if (chunk) first();
    chunks.push(chunk);
    yield chunk;
  }
}

function protocolRememberedReply(message: InputMessage): string | undefined {
  if (message.metadata?.protocolRemembered !== true) return undefined;
  return typeof message.metadata.protocolConfirmation === "string"
    ? message.metadata.protocolConfirmation
    : "Ok, lo ricordo.";
}
