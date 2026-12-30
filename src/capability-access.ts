import type {
  ApprovalGate,
  ApprovalSubject,
  Capability,
  CapabilityCatalog,
  CapabilityDiscovery,
  CapabilityDiscoveryQuery,
  CapabilityExecutionContext,
  CapabilityManifest,
  CapabilityResult,
  EventBus,
} from "@plaios/core/domain";

import { memoryUserId } from "./agent-memory-context.js";
import { approvalManifest } from "./approval-policy.js";
import type { HeldCall } from "./held-calls.js";
import { captureAttachments } from "./message-attachments.js";
import { publish, TurnScope, turns } from "./turn-scope.js";
import type { InterfaceKind } from "./types.js";

export interface Caller {
  kind: InterfaceKind;
  instanceId: string;
  channel?(): string | undefined;
  signal: AbortSignal;
}

interface Policies {
  ownerId(): string | undefined;
  /** null means the configured gate could not start. undefined means none is installed. */
  gate(): ApprovalGate | null | undefined;
  events(): EventBus | undefined;
  /** Keeps a call until the owner answers, to run it then. False when it cannot. */
  hold?(call: HeldCall): Promise<boolean>;
}

const WAITING = "Waiting for the owner, who sees this exact call in PLAIOS and can allow it. Once allowed, PLAIOS runs it by itself "
  + "and continues this conversation with the result. Do not repeat it and do not ask for permission in the chat: say in one line what is waiting.";

interface Registered {
  source: "host" | "component" | "transport";
  capability: Capability;
  manifest: CapabilityManifest;
  signal: AbortSignal;
}

/**
 * Discovery indexes descriptors. Only the host holds the implementations.
 * Every execution, including a nested call, goes through the same gate.
 */
export class CapabilityAccess {
  private readonly registered = new Map<string, Registered>();
  private readonly names = new Map<string, string>();

  constructor(
    private readonly discovery: CapabilityDiscovery,
    private readonly policies: Policies,
  ) {}

  async register(
    capability: Capability,
    signal: AbortSignal,
    source: Registered["source"] = "component",
  ): Promise<void> {
    const manifest = immutable(structuredClone(capability.manifest));
    const key = identity(manifest);
    const old = this.registered.get(key);
    if (old?.capability === capability) return;
    if (old && !old.signal.aborted) {
      throw new Error("Duplicate capability id and version: " + manifest.id);
    }

    const named = this.names.get(manifest.name);
    if (named && named !== manifest.id) {
      throw new Error("Duplicate tool name: " + manifest.name);
    }

    const descriptor: Capability = Object.freeze({
      manifest,
      docs() {
        signal.throwIfAborted();

        return capability.docs();
      },
      uiComponents() {
        signal.throwIfAborted();

        return structuredClone(capability.uiComponents());
      },
      execute: async () => failure("NOT_EXECUTABLE", "Use a scoped catalog to invoke this capability."),
    });

    await this.discovery.register(descriptor);
    this.names.set(manifest.name, manifest.id);
    this.registered.set(key, { capability, manifest, signal, source });
  }

  forComponent(caller: Caller): CapabilityCatalog {
    return Object.freeze({
      get: async (id: string, version?: string) => {
        caller.signal.throwIfAborted();

        const result = await this.discovery.get(id, version);
        if (!result || result.manifest.id !== id || (version && result.manifest.version !== version)) return;

        const entry = this.registered.get(identity(result.manifest));
        if (!entry || entry.signal.aborted) return;

        return this.view(caller, entry);
      },
      discover: async (query?: CapabilityDiscoveryQuery) => {
        caller.signal.throwIfAborted();

        const results = await this.discovery.discover(structuredClone(query));
        return results.flatMap((manifest) => {
          const entry = this.registered.get(identity(manifest));
          return entry && !entry.signal.aborted ? [entry.manifest] : [];
        });
      },
    });
  }

  private view(caller: Caller, entry: Registered): Capability {
    const { manifest, capability } = entry;

    return Object.freeze({
      manifest,
      docs() {
        caller.signal.throwIfAborted();
        entry.signal.throwIfAborted();

        return capability.docs();
      },
      uiComponents() {
        caller.signal.throwIfAborted();
        entry.signal.throwIfAborted();

        return structuredClone(capability.uiComponents());
      },
      ...(capability.canHandleReadOnly ? {
        canHandleReadOnly: (text: string) => !caller.signal.aborted && !entry.signal.aborted
          && capability.canHandleReadOnly!(text) === true,
      } : {}),
      execute: (input: unknown, context: CapabilityExecutionContext) => this.execute(caller, entry, input, context),
    });
  }

  private async execute(
    caller: Caller,
    entry: Registered,
    supplied: unknown,
    request: CapabilityExecutionContext,
  ): Promise<CapabilityResult> {
    const turn = turns.getStore();
    const { capability, manifest } = entry;

    if (caller.signal.aborted || entry.signal.aborted || turn?.finished) {
      return failure("INACTIVE", "The component or turn is no longer active.");
    }

    if (!["agent", "input", "action"].includes(caller.kind) || (caller.kind === "agent" && !turn)) {
      return failure("FORBIDDEN", "This catalog cannot execute tools outside an agent turn.");
    }

    const guestTurn = Boolean(turn?.origin.guest || turn?.origin.metadata?.guest || turn?.origin.metadata?.anonymous);
    if ((guestTurn || request.metadata?.guest) && (entry.source === "host" || manifest.permissions?.includes("display.present"))) {
      return failure("FORBIDDEN", "Host tools and displays are private.");
    }

    const privateMedia = manifest.permissions?.includes("attachments.read");
    if (entry.source === "transport" || manifest.execution?.ownerOnly || privateMedia) {
      const owner = this.policies.ownerId();
      if (!owner || guestTurn || request.metadata?.guest || memoryUserId(turn?.origin ?? request) !== owner) {
        return failure("FORBIDDEN", "This operation requires the authenticated owner.");
      }
    }

    if (guestTurn && !turn?.origin.guest?.capabilityIds?.includes(manifest.id)) {
      return failure("FORBIDDEN", "The guest is not allowed to use this tool.");
    }

    if (!turn) {
      // A transport handles its own voice session. Other background work runs for the configured
      // owner. Neither kind can nominate another user, or turn a guest into an owner on a nested call.
      const guest = caller.kind === "input" && request.metadata?.guest === true;
      if (guest) {
        if (request.userId) {
          return failure("FORBIDDEN", "Guest identity or destination is invalid.");
        }
      } else if (!memoryUserId(request) || request.userId !== this.policies.ownerId()) {
        return failure("FORBIDDEN", "Background tools require the configured owner.");
      }
    }

    const context = invocationContext(caller, request, entry.signal);
    let input: unknown;
    try {
      input = structuredClone(supplied);
    } catch {
      return failure("INVALID_INPUT", "Tool arguments must be data.");
    }

    const started = Date.now();
    let result: CapabilityResult | undefined;
    let images: Awaited<ReturnType<typeof captureAttachments>> | undefined;

    try {
      if (context.signal?.aborted) return result = failure("ABORTED", "Call cancelled.");

      const gate = this.policies.gate();
      const effective = approvalManifest(manifest, input);
      if (gate === null || (!gate && effective.execution?.requiresApproval)) {
        return result = failure("APPROVAL_DENIED", "The required approval gate is unavailable.");
      }

      if (privateMedia && caller.kind === "agent" && turn?.origin.attachments?.length) {
        try {
          images = await captureAttachments(turn.origin.attachments, () =>
            turns.getStore() === turn && !turn.finished && !context.signal?.aborted,
          );
        } catch {
          return result = failure("INVALID_ATTACHMENT", "The attached images are unavailable, invalid or too large.");
        }
      }

      if (gate) {
        try {
          const subject = capability.approvalSubject ? await subjectOf(capability, input) : undefined;
          const decision = await gate.authorize({
            manifest: effective,
            ...(subject ? { subject } : {}),
            ...(images ? { attachmentDigest: images.digest } : {}),
            context: { ...context, metadata: structuredClone(context.metadata) },
            input: structuredClone(input),
            verifiedRead: verifiedRead(caller, entry, input),
          });

          // The gate could tell this call from the others of the same tool, which can still go on.
          const onlyThisCall = subject ? { onlyThisCall: true } : undefined;

          if (decision.status === "pending") {
            const { approvalId } = decision;
            // Images do not outlive their turn.
            const isHeld = caller.kind === "agent" && !images && await this.hold(approvalId, entry, input, subject?.preview);

            return result = failure("APPROVAL_REQUIRED", isHeld ? WAITING : "Approve the action in Main before retrying.", {
              approvalId,
              ...onlyThisCall,
            });
          }

          if (decision.status !== "allowed") {
            return result = failure("APPROVAL_DENIED", decision.reason || "Action denied.", onlyThisCall);
          }
        } catch {
          return result = failure("APPROVAL_DENIED", "Approval could not be verified.");
        }
      }

      if (context.signal?.aborted || turn?.finished) return result = failure("ABORTED", "Call cancelled.");

      const invoke = () => capability.execute(input, images ? { ...context, attachments: images.reader } : context);
      const response = turn ? await invoke() : await inBackgroundScope(context, caller, invoke);
      result = structuredClone(response);

      return result;
    } finally {
      images?.close();
      const item = {
        capabilityId: manifest.id,
        durationMs: Date.now() - started,
        ok: result?.success === true,
        ...(!result?.success ? { errorCode: eventCode(result?.error?.code) } : {}),
      };

      turn?.tools.push(item);
      publish(this.policies.events(), {
        type: item.ok ? "capability.completed" : "capability.failed",
        userId: context.metadata?.guest ? undefined : context.userId,
        correlationId: turn?.id ?? context.runId,
        data: item,
      });
    }
  }

  private async hold(approvalId: string, { manifest }: Registered, input: unknown, preview?: string): Promise<boolean> {
    const turn = turns.getStore();
    if (!turn || !this.policies.hold) return false;

    const { channel, sessionId, userId, text, metadata } = turn.origin;
    const { outputChannel, capabilityIds, modelTier } = turn.run;

    try {
      return await this.policies.hold({
        approvalId,
        capabilityId: manifest.id,
        version: manifest.version,
        tool: manifest.name,
        input,
        preview,
        message: { channel, sessionId, userId, text, metadata },
        outputChannel,
        capabilityIds,
        modelTier,
        results: turn.approved,
      });
    } catch (error) {
      console.warn("[dynamic] Approval not followed:", error instanceof Error ? error.message : error);

      return false;
    }
  }
}

/** The capability describes its own call. A mistake there only means that the owner is asked. */
async function subjectOf(capability: Capability, input: unknown): Promise<ApprovalSubject | undefined> {
  try {
    return structuredClone(await capability.approvalSubject?.(structuredClone(input)));
  } catch {
    return;
  }
}

function invocationContext(
  caller: Caller,
  request: CapabilityExecutionContext,
  target: AbortSignal,
): CapabilityExecutionContext {
  const turn = turns.getStore();
  const origin = turn?.origin;
  const signal = AbortSignal.any([caller.signal, target, ...(request.signal ? [request.signal] : [])]);
  const fromAgent = Boolean(origin && caller.kind === "agent");
  const fromInput = !origin && caller.kind === "input";
  const source = fromAgent ? origin?.metadata : fromInput ? request.metadata : undefined;
  const guest = Boolean(origin?.guest || origin?.metadata?.guest || origin?.metadata?.anonymous || request.metadata?.guest);
  const channel = fromAgent ? origin?.channel : fromInput ? caller.channel?.() : caller.instanceId;
  const metadata = structuredClone({
    channel,
    guest,
    proactive: (!fromInput && !fromAgent) || source?.proactive === true,
    bypassModel: fromAgent && !guest && request.metadata?.bypassModel === true,
    originalText: typeof source?.originalText === "string" ? source.originalText : fromAgent ? origin?.text : undefined,
    inputMessageId: fromAgent ? origin?.id : undefined,
    ...(!guest ? {
      device: source?.device,
      deviceId: source?.deviceId,
      room: source?.room,
      messageThreadId: source?.messageThreadId,
      replyToMessageId: source?.replyToMessageId,
    } : {}),
    ...(!origin && typeof request.metadata?.missionId === "string"
      ? { missionId: request.metadata.missionId }
      : {}),
  });

  return {
    runId: request.runId,
    callId: request.callId,
    sessionId: origin?.sessionId ?? request.sessionId,
    userId: origin ? origin.userId : request.userId,
    startedAt: new Date(request.startedAt),
    metadata,
    signal,
  };
}

async function inBackgroundScope(
  context: CapabilityExecutionContext,
  caller: Caller,
  invoke: () => Promise<CapabilityResult>,
): Promise<CapabilityResult> {
  const scope = new TurnScope({
    id: context.callId,
    channel: caller.channel?.() ?? caller.instanceId,
    sessionId: context.sessionId ?? context.runId,
    userId: context.userId,
    text: "",
    createdAt: context.startedAt,
    metadata: context.metadata,
    ...(context.metadata?.guest ? { guest: { instructions: "Guest", capabilityIds: [] } } : {}),
  });

  try {
    return await turns.run(scope, invoke);
  } finally {
    scope.finished = true;
  }
}

function eventCode(value: unknown): string {
  return typeof value === "string" && /^[A-Z][A-Z_0-9]{0,47}$/.test(value) ? value : "TOOL_FAILURE";
}

function verifiedRead(caller: Caller, { manifest, capability }: Registered, input: unknown): boolean {
  const turn = turns.getStore();
  if (!turn || caller.kind !== "agent" || !turn.directReads.has(manifest.id) || turn.origin.guest) return false;
  if (!manifest.tags?.includes("direct-read") || !input || typeof input !== "object") return false;
  if (Object.keys(input).some((key) => key !== "text" && key !== "history")) return false;

  const original = turn.origin.metadata?.originalText ?? turn.origin.text;
  const text = (input as { text?: unknown }).text;

  return typeof text === "string" && text === original && capability.canHandleReadOnly?.(text) === true;
}

function identity({ id, version }: CapabilityManifest): string {
  return JSON.stringify([id, version]);
}

function immutable<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) immutable(child);
  }

  return value;
}

function failure(code: string, message: string, details?: unknown): CapabilityResult {
  return { success: false, error: { code, message, retryable: false, ...(details ? { details } : {}) } };
}
