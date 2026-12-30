import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { AgentLoopEvent, InputAttachment, InputInterface, InputListener, OutputContent, OutputInterface } from "@plaios/core";

import { buildOpenUIInstructions } from "./openui-prompt.js";
import { StepFeed } from "./step-feed.js";
import type { AgentRunDto, ChatStep, OpenUIComponentSpec } from "./types.js";

interface PendingChat {
  chunks: string[];
  run?: AgentRunDto;
  onDelta?: (delta: string) => void;
  onStep?: (step: ChatStep) => void;
  feed: StepFeed;
}

/** Chat channel of the control plane UI. Each request runs in its own async context so concurrent chats stay correlated. */
export class WebChat implements InputInterface, OutputInterface {
  readonly channel = "web" as const;
  readonly description = "The PLAIOS web UI chat that originated this message";
  private components: readonly OpenUIComponentSpec[] = [];
  private prompt = buildOpenUIInstructions();

  /** Formatting rules for this channel: OpenUI Lang plus whatever components the installed plugins expose. */
  get instructions(): string { return this.prompt; }

  setComponents(components: readonly OpenUIComponentSpec[]): void {
    if (JSON.stringify(components) === JSON.stringify(this.components)) return;
    this.components = components;
    this.prompt = buildOpenUIInstructions(components);
  }
  private readonly context = new AsyncLocalStorage<PendingChat>();
  private listener?: InputListener;
  private resolveStopped?: () => void;

  constructor(private readonly userId?: string) {}

  async start(listener: InputListener): Promise<void> {
    this.listener = listener;
    await new Promise<void>((resolve) => { this.resolveStopped = resolve; });
  }

  async stop(): Promise<void> {
    this.listener = undefined;
    this.resolveStopped?.();
  }

  async write(content: OutputContent): Promise<void> {
    const pending = this.context.getStore();
    if (!pending) throw new Error("WebChat.write must run inside an active chat request");
    // The answer starting ends the chat's own thinking.
    pending.feed.closeThought();
    const push = (chunk: string) => { pending.chunks.push(chunk); pending.onDelta?.(chunk); };
    if (typeof content === "string") push(content);
    else for await (const chunk of content) push(chunk);
  }

  onRun(run: AgentRunDto): void {
    const pending = this.context.getStore();
    if (pending) pending.run = run;
  }

  /** Loop events of the current chat; a sub-agent's events carry the step they nest under. */
  onEvent(event: AgentLoopEvent, parentId?: string): void {
    this.context.getStore()?.feed.event(event, parentId);
  }

  step(step: ChatStep): void {
    this.context.getStore()?.onStep?.(step);
  }

  /** `input` carries attachments: images for the model, and the text the history keeps instead of inlined files. */
  async ask(text: string, sessionId: string, onDelta?: (delta: string) => void, onStep?: (step: ChatStep) => void, input: { attachments?: InputAttachment[]; originalText?: string; device?: string } = {}): Promise<{ text: string; capabilityIds: string[] }> {
    const listener = this.listener;
    if (!listener) throw new Error("Message runtime is not running");

    return this.follow(async () => listener({
      id: randomUUID(),
      channel: this.channel,
      sessionId,
      userId: this.userId,
      text,
      ...(input.attachments?.length ? { attachments: input.attachments } : {}),
      createdAt: new Date(),
      metadata: {
        preferredOutputChannel: this.channel,
        ...(input.device ? { device: input.device } : {}),
        ...(input.originalText ? { originalText: input.originalText } : {}),
      },
    }), onDelta, onStep);
  }

  /** Collects what one turn writes here, whoever started it. */
  async follow(turn: () => Promise<void>, onDelta?: (delta: string) => void, onStep?: (step: ChatStep) => void): Promise<{ text: string; capabilityIds: string[] }> {
    const pending: PendingChat = { chunks: [], onDelta, onStep, feed: new StepFeed((step) => onStep?.(step)) };
    // Orchestration runs before the agent loop emits anything; discovery closes this step.
    onStep?.({ id: "plan", kind: "plan", label: "Planning", status: "running", startedAt: new Date().toISOString() });
    await this.context.run(pending, turn);

    return { text: pending.chunks.join(""), capabilityIds: pending.run?.capabilityIds ?? [] };
  }
}
