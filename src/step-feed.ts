import type { AgentLoopEvent } from "@plaios/core";

import type { ChatStep } from "./types.js";

const PREVIEW = 160;
const FULL = 4_000;

/** Turns agent loop events into work log lines. One feed per turn: it knows which thought is still being written. */
export class StepFeed {
  /** Per agent (`""` for the turn's own); the next action closes it. */
  private readonly thoughts = new Map<string, string>();
  private thoughtCount = 0;

  constructor(private readonly emit: (step: ChatStep) => void) {}

  /** A sub-agent's events carry the step they nest under. */
  event(event: AgentLoopEvent, parentId?: string): void {
    if (event.type === "model.reasoning") return this.think(event.delta, parentId);
    this.closeThought(parentId);

    // The plan tool draws its own checklist; a line per update would only repeat it.
    if ("capability" in event && event.capability === "update_plan") return;

    const step = toStep(event);
    if (!step) return;
    if (!parentId) return this.emit(step);

    // A sub-agent's own planning would overwrite the turn's planning line.
    if (step.kind !== "plan") this.emit({ ...step, parentId });
  }

  closeThought(parentId = ""): void {
    const id = this.thoughts.get(parentId);
    if (!id) return;

    this.thoughts.delete(parentId);
    this.emit({ id, kind: "thought", label: "Thought", status: "done", endedAt: new Date().toISOString() });
  }

  /** Grows the current thought line, or starts one after an action. */
  private think(delta: string, parentId?: string): void {
    if (!delta) return;

    const key = parentId ?? "";
    let id = this.thoughts.get(key);
    const first = !id;
    if (!id) {
      id = `thought-${this.thoughtCount += 1}`;
      this.thoughts.set(key, id);
    }

    this.emit({
      id,
      kind: "thought",
      label: "Thought",
      status: "running",
      delta,
      ...(first ? { startedAt: new Date().toISOString(), ...(parentId ? { parentId } : {}) } : {}),
    });
  }
}

function toStep(event: AgentLoopEvent): ChatStep | undefined {
  const at = event.at.toISOString();
  switch (event.type) {
    case "discovery.started": return { id: "plan", kind: "plan", label: "Planning", status: "done", endedAt: at };
    case "capability.started": {
      const input = pretty(event.arguments);
      return { id: event.callId, kind: "tool", label: event.capability, status: "running", detail: clip(oneLine(input), PREVIEW), input: clip(input, FULL), startedAt: at };
    }
    case "capability.completed": {
      const result = event.result as { success?: boolean; data?: unknown; error?: { code?: string; message?: string; details?: { approvalId?: unknown } } } | undefined;
      const failed = result?.success === false;
      const approvalId = result?.error?.code === "APPROVAL_REQUIRED" ? result.error.details?.approvalId : undefined;

      if (typeof approvalId === "string") {
        return { id: event.callId, kind: "tool", label: event.capability, status: "done", approvalId, endedAt: at };
      }

      const output = pretty(failed ? result?.error : result?.data ?? result);
      return { id: event.callId, kind: "tool", label: event.capability, status: failed ? "failed" : "done", ...(failed ? { detail: clip(result?.error?.message ?? output, PREVIEW) } : {}), output: clip(output, FULL), endedAt: at };
    }
    case "capability.failed": return { id: event.callId, kind: "tool", label: event.capability, status: "failed", detail: clip(event.error, PREVIEW), output: clip(event.error, FULL), endedAt: at };
    // The model's own turns show as the work log's "Thinking" header, not as lines.
    default: return undefined;
  }
}

function pretty(value: unknown): string {
  if (typeof value === "string") return value;
  try { return JSON.stringify(value, null, 2) ?? String(value); } catch { return String(value); }
}

export function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function clip(text: string | undefined, max = 200): string | undefined {
  return text && text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
