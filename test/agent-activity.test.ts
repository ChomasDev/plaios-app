import assert from "node:assert/strict";
import test from "node:test";
import type { AgentLoop, InputListener, InputMessage, Memory, Orchestrator, OutputInterface } from "@plaios/core";

import { AgentActivity } from "../src/agent-activity.js";
import { AgentRuntime } from "../src/agent-runtime.js";
import { SubagentsCapability } from "../src/subagents.js";

const message: InputMessage = {
  id: "m1",
  channel: "telegram",
  sessionId: "s1",
  userId: "thomas",
  text: "Trova un volo\nper Lisbona",
  createdAt: new Date(),
};

/** A runtime with one input and output; `run` is what the agent does. */
async function start(activity: AgentActivity, run: AgentLoop["run"], channel = "telegram") {
  let listener: InputListener | undefined;
  let stopped: () => void = () => undefined;
  const written: string[] = [];
  const runtime = new AgentRuntime({
    inputs: [{
      channel,
      start: (next: InputListener) => { listener = next; return new Promise<void>((resolve) => { stopped = resolve; }); },
      stop: async () => stopped(),
    }],
    outputs: [{ channel, async write(content) { written.push(String(content)); } } as OutputInterface],
    memory: { async remember() {}, async recall() { return []; } } as unknown as Memory,
    orchestrator: { async orchestrate() { return { capabilityIds: [], outputChannel: channel }; } } as Orchestrator,
    agentLoop: { run } as AgentLoop,
    onTurn: (turn) => activity.start(turn),
    onRun: (_run, turn) => activity.end(turn),
    onEvent: (event) => activity.event(event),
  });
  runtime.start();
  await new Promise<void>((resolve) => setImmediate(resolve));

  return { send: async (next: InputMessage) => listener!(next), runtime, written };
}

test("follows a turn of any channel, its actions and its sub-agents", async () => {
  const activity = new AgentActivity();
  const at = new Date();
  const loop = {
    run: async (request: InputMessage, options: Parameters<AgentLoop["run"]>[1]) => {
      if (request.channel === "subagent") {
        await options.onEvent?.({ type: "capability.started", runId: "r2", at, callId: "c2", capability: "web_search", arguments: { q: "volo" } });
        return { type: "text" as const, text: "89 euro" };
      }

      await options.onEvent?.({ type: "model.reasoning", runId: "r", at, delta: "Cerco i prezzi" });
      await options.onEvent?.({ type: "capability.started", runId: "r", at, callId: "call", capability: "run_subagents", arguments: {} });
      await subagents.execute({ tasks: [{ title: "Prezzi", task: "Confronta" }] }, { runId: "r", callId: "call", startedAt: at });

      const [live] = activity.snapshot().runs;
      assert.equal(live?.status, "running");
      assert.equal(live.title, "Trova un volo");
      assert.equal(live.channel, "telegram");
      assert.equal(live.sessionId, undefined);
      assert.deepEqual(live.agents.map(({ title, status, toolCalls, doing }) => ({ title, status, toolCalls, doing: doing?.label })), [
        { title: "Prezzi", status: "done", toolCalls: 1, doing: "web_search" },
      ]);

      return { type: "text" as const, text: "Costa 89 euro." };
    },
  } as unknown as AgentLoop;
  const subagents = new SubagentsCapability({
    agentLoop: () => loop,
    discovery: () => undefined,
    step: (step) => activity.step(step),
    event: (event, parentId) => activity.event(event, parentId),
    stopSignal: (id) => activity.stopSignal(id),
  });
  const { send, runtime } = await start(activity, loop.run);
  await send(message);

  const [done] = activity.snapshot().runs;
  assert.equal(done?.status, "done");
  assert.ok(done.endedAt);
  const detail = activity.detail(done.id);
  assert.equal(detail?.question, message.text);
  assert.equal(detail.answer, "Costa 89 euro.");
  assert.ok(detail.steps.every(({ status }) => status !== "running"));
  assert.equal(activity.stop(done.id), false);
  await runtime.stop();
});

test("the owner can stop one sub-agent, or the whole request", async () => {
  const activity = new AgentActivity();
  const waiting = (signal?: AbortSignal) => new Promise<never>((_, reject) => {
    signal!.addEventListener("abort", () => reject(new Error("socket closed")), { once: true });
  });
  const loop = { run: (_request: InputMessage, options: { signal?: AbortSignal }) => waiting(options.signal) } as unknown as AgentLoop;
  const subagents = new SubagentsCapability({
    agentLoop: () => loop,
    discovery: () => undefined,
    step: (step) => activity.step(step),
    event: () => undefined,
    stopSignal: (id) => activity.stopSignal(id),
  });
  const { send, runtime, written } = await start(activity, async (_request, options) => {
    const work = subagents.execute({ tasks: [{ title: "A", task: "a" }] }, { runId: "r", callId: "call", startedAt: new Date() });
    await new Promise<void>((resolve) => setImmediate(resolve));

    const [live] = activity.snapshot().runs;
    assert.equal(activity.stop(live!.id, "unknown"), false);
    assert.equal(activity.stop(live!.id, "call:0"), true);
    const result = await work;
    assert.deepEqual(result.success && result.data.reports, [{ title: "A", ok: false, report: "Stopped by the user." }]);
    assert.equal(activity.snapshot().runs[0]?.agents[0]?.status, "stopped");

    setImmediate(() => activity.stop(live!.id));
    return waiting(options.signal);
  });

  await assert.rejects(send(message), /Fermato/);
  assert.equal(activity.snapshot().runs[0]?.status, "stopped");
  assert.deepEqual(written, []);
  await runtime.stop();
});

test("a delivered notification is not an agent at work, and old work is forgotten", async () => {
  const activity = new AgentActivity();
  const { send, runtime } = await start(activity, async () => ({ type: "text", text: "ok" }), "web");
  await send({ ...message, channel: "web", metadata: { notificationOnly: true } }).catch(() => undefined);
  assert.deepEqual(activity.snapshot().runs, []);

  for (let index = 0; index < 45; index += 1) {
    await send({ ...message, id: String(index), channel: "web", text: `Richiesta ${index}`, metadata: { title: index === 44 ? "Briefing" : undefined } });
  }
  const { runs } = activity.snapshot();
  assert.equal(runs.length, 40);
  assert.equal(runs[0]?.title, "Briefing");
  assert.equal(runs[0].sessionId, "s1");
  await runtime.stop();
});
