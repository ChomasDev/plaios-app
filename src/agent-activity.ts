import type { AgentLoopEvent } from "@plaios/core";

import type { AgentActivityDto, AgentDetailDto, AgentDoing, AgentGroupDto, AgentStatus } from "./agent-activity-types.js";
import { mergeStep } from "./conversation-store.js";
import { StepFeed, clip, oneLine } from "./step-feed.js";
import { turns, type TurnScope } from "./turn-scope.js";
import type { ChatStep } from "./types.js";

const MAX_FINISHED = 40;
const MAX_STEPS = 300;
const MAX_TITLE = 90;
const MAX_DOING = 160;

interface Work {
  turn: TurnScope;
  steps: ChatStep[];
  feed: StepFeed;
  children: Map<string, AbortController>;
  endedAt?: string;
}

/**
 * Follows every agent turn, whatever channel started it, so the owner can see and stop it.
 * shortcut: in memory only, like telemetry; persist it if yesterday's work must survive a restart.
 */
export class AgentActivity {
  private readonly works = new Map<string, Work>();

  start(turn: TurnScope): void {
    // A notification is delivered as it is: no agent works on it.
    if (turn.origin.metadata?.notificationOnly === true) return;

    const work: Work = {
      turn,
      steps: [],
      feed: new StepFeed((step) => this.add(work, step)),
      children: new Map(),
    };
    this.works.set(turn.id, work);
  }

  event(event: AgentLoopEvent, parentId?: string): void {
    this.current()?.feed.event(event, parentId);
  }

  step(step: ChatStep): void {
    const work = this.current();
    if (work) this.add(work, step);
  }

  /** Each sub-agent of the current turn gets its own way to be stopped. */
  stopSignal(agentId: string): AbortSignal | undefined {
    const work = this.current();
    if (!work) return;

    const controller = new AbortController();
    work.children.set(agentId, controller);

    return controller.signal;
  }

  end(turn: TurnScope): void {
    const work = this.works.get(turn.id);
    if (!work) return;

    work.endedAt = new Date().toISOString();
    work.steps = work.steps.map((step) => step.status === "running"
      ? { ...step, status: turn.run.ok ? "done" : "failed", endedAt: work.endedAt }
      : step);

    const finished = [...this.works.values()].filter(({ endedAt }) => endedAt);
    for (const old of finished.slice(0, -MAX_FINISHED)) this.works.delete(old.turn.id);
  }

  snapshot(): AgentActivityDto {
    return { runs: [...this.works.values()].reverse().map(summaryOf) };
  }

  detail(id: string): AgentDetailDto | undefined {
    const work = this.works.get(id);
    if (!work) return;

    const { origin, answer, run } = work.turn;

    return {
      ...summaryOf(work),
      question: questionOf(origin),
      answer,
      error: run.error,
      steps: work.steps,
      model: run.model === "none" ? undefined : run.model,
      inputTokens: run.inputTokens,
      outputTokens: run.outputTokens,
      estimatedTokens: run.estimatedTokens,
    };
  }

  /** Without `agentId` the whole request stops, sub-agents included. */
  stop(id: string, agentId?: string): boolean {
    const work = this.works.get(id);
    if (!work || work.endedAt) return false;

    const target = agentId === undefined ? work.turn.stop : work.children.get(agentId);
    if (!target || (agentId && stepOf(work, agentId)?.status !== "running")) return false;

    target.abort();

    return true;
  }

  private current(): Work | undefined {
    const turn = turns.getStore();
    const work = turn && this.works.get(turn.id);

    return work?.endedAt ? undefined : work;
  }

  private add(work: Work, step: ChatStep): void {
    const known = work.steps.length >= MAX_STEPS && work.steps.some(({ id }) => id === step.id);
    // The checklist and the sub-agents stay; the oldest actions make room for the new ones.
    if (work.steps.length >= MAX_STEPS && !known) {
      const oldest = work.steps.findIndex(({ kind, status }) => (kind === "tool" || kind === "thought") && status !== "running");
      work.steps = work.steps.filter((_, index) => index !== Math.max(oldest, 0));
    }

    work.steps = mergeStep(work.steps, step);
  }
}

function summaryOf(work: Work): AgentGroupDto {
  const { turn, steps, endedAt } = work;
  const { origin, run } = turn;
  const plan = steps.find(({ kind }) => kind === "todo")?.items;

  return {
    id: turn.id,
    title: titleOf(origin),
    channel: origin.channel,
    ...(origin.channel === "web" ? { sessionId: origin.sessionId } : {}),
    ...(origin.guest ? { guest: true as const } : {}),
    status: !endedAt ? "running" : run.ok ? "done" : turn.stop.signal.aborted ? "stopped" : "failed",
    startedAt: run.at,
    endedAt,
    toolCalls: steps.filter(({ kind, parentId }) => kind === "tool" && !isAgent(steps, parentId)).length,
    doing: doingOf(steps),
    ...(plan ? { plan: { done: plan.filter(({ status }) => status === "done").length, total: plan.length } } : {}),
    agents: steps.filter(({ kind }) => kind === "agent").map((step) => ({
      id: step.id,
      title: step.label,
      status: childStatus(work, step),
      startedAt: step.startedAt ?? run.at,
      endedAt: step.endedAt,
      toolCalls: steps.filter(({ kind, parentId }) => kind === "tool" && parentId === step.id).length,
      doing: doingOf(steps, step.id),
    })),
  };
}

function childStatus({ turn, children }: Work, { id, status }: ChatStep): AgentStatus {
  if (status !== "failed") return status;

  return turn.stop.signal.aborted || children.get(id)?.signal.aborted ? "stopped" : "failed";
}

function doingOf(steps: readonly ChatStep[], agentId?: string): AgentDoing | undefined {
  const step = steps
    .filter(({ kind, parentId }) => (kind === "tool" || kind === "thought")
      && (agentId ? parentId === agentId : !isAgent(steps, parentId)))
    .at(-1);
  if (!step) return;

  // A thought is still being written: its end is what the agent is thinking now.
  const detail = step.kind === "thought" ? oneLine(step.output ?? "").slice(-MAX_DOING) : step.detail;

  return { kind: step.kind, label: step.label, detail, status: step.status };
}

function isAgent(steps: readonly ChatStep[], id?: string): boolean {
  return id !== undefined && steps.some((step) => step.id === id && step.kind === "agent");
}

function stepOf({ steps }: Work, id: string): ChatStep | undefined {
  return steps.find((step) => step.id === id);
}

function questionOf({ text, metadata }: TurnScope["origin"]): string {
  return typeof metadata?.originalText === "string" ? metadata.originalText : text;
}

/** An input can name its work (a scheduled job has a name); a person's request is its own title. */
function titleOf(origin: TurnScope["origin"]): string {
  const { title } = origin.metadata ?? {};
  const named = typeof title === "string" && title.trim();
  const firstLine = questionOf(origin).split("\n").find((line) => line.trim()) ?? "";

  return clip(oneLine(named || firstLine), MAX_TITLE) || "Richiesta";
}
