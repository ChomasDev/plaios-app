import assert from "node:assert/strict";
import test from "node:test";
import type {
  AgentLoop,
  AgentLoopEvent,
  AgentLoopOptions,
  ApprovalDecision,
  ApprovalRequest,
  Capability,
  CapabilityDiscovery,
  CapabilityResult,
  Database,
  DatabaseRecord,
  InputListener,
  InputMessage,
  Memory,
  Orchestrator,
  OutputInterface,
} from "@plaios/core";

import { AgentRuntime } from "../src/agent-runtime.js";
import { CapabilityAccess } from "../src/capability-access.js";
import { HeldCalls, approvalMarkdown, approvalText, withResult, type HeldCall } from "../src/held-calls.js";

function database(): Database {
  const rows = new Map<string, DatabaseRecord>();

  return {
    namespace: "host",
    async init() {},
    async get(_table: string, target?: unknown) {
      return typeof target === "string" ? structuredClone(rows.get(target)) : structuredClone([...rows.values()]);
    },
    async set(_table: string, id: string, value: DatabaseRecord) { rows.set(id, structuredClone(value)); return value; },
    async delete(_table: string, id: string) { return Number(rows.delete(id)); },
  } as unknown as Database;
}

/** The host pieces that take part, with a gate that waits for `answer`. */
async function setup(overrides: { execute?: Capability["execute"]; subject?: Capability["approvalSubject"] } = {}) {
  const view = database();
  const held = new HeldCalls(() => view);
  const asked: ApprovalRequest[] = [];
  const executed: unknown[] = [];
  const written: string[] = [];
  const runs: { message: InputMessage; options: AgentLoopOptions }[] = [];
  const events: AgentLoopEvent[] = [];
  let decision: ApprovalDecision = { status: "pending", approvalId: "approval-1" };
  let listener!: InputListener;
  let orchestrated = 0;

  const registry = new Map<string, Capability>();
  const access = new CapabilityAccess({
    async register(descriptor) { registry.set(descriptor.manifest.id, descriptor); },
    async get(id) { return registry.get(id); },
    async discover() { return []; },
  } as CapabilityDiscovery, {
    ownerId: () => "owner",
    gate: () => ({
      async authorize(request) {
        asked.push(request);

        return decision;
      },
    }),
    events: () => undefined,
    hold: (call) => held.hold(call),
  });
  const { signal } = new AbortController();
  await access.register({
    manifest: { id: "cli.run", name: "run", version: "1", description: "Run", inputSchema: { type: "object" } },
    docs: () => "",
    uiComponents: () => [],
    approvalSubject: overrides.subject ?? ((input) => ({ preview: `run ${(input as { command: string }).command}` })),
    execute: overrides.execute ?? (async (input) => {
      executed.push(input);

      return { success: true, data: { exitCode: 0, stdout: "done" } };
    }),
  }, signal);
  const tools = access.forComponent({ kind: "agent", instanceId: "agent", signal });

  let answers: ((message: InputMessage) => Promise<string>)[] = [];
  const agentLoop = {
    async run(message: InputMessage, options: AgentLoopOptions) {
      runs.push({ message, options });

      return { type: "text" as const, text: await answers.shift()!(message) };
    },
  } as AgentLoop;
  const output = (channel: string): OutputInterface => ({
    channel,
    async write(content) { written.push(`${channel}: ${content as string}`); },
  });
  const runtime = new AgentRuntime({
    inputs: [{ channel: "cron", start(next) { listener = next; return new Promise(() => {}); }, async stop() {} }],
    outputs: [output("cron"), output("telegram")],
    memory: { async remember() {}, async recall() { return []; }, async get() { return undefined; }, async forget() { return false; }, async clear() { return 0; } } as Memory,
    orchestrator: { async orchestrate() { orchestrated++; return { capabilityIds: ["cli.run"], outputChannel: "telegram", modelTier: "economy" }; } } as Orchestrator,
    agentLoop,
    ownerId: "owner",
    onEvent: (event) => { events.push(event); },
  });
  runtime.start();

  const call = async (input: unknown): Promise<CapabilityResult> =>
    (await tools.get("cli.run"))!.execute(input, { runId: "run", callId: "call", startedAt: new Date() });

  return {
    held, tools, runtime, asked, executed, written, runs, events, call,
    answer: (next: ApprovalDecision) => { decision = next; },
    script: (next: typeof answers) => { answers = next; },
    ask: (text: string) => listener({
      id: "message", channel: "cron", sessionId: "job", userId: "owner", text,
      createdAt: new Date(), metadata: { proactive: true, title: "Night job", originalText: "old words" },
    }),
    orchestrated: () => orchestrated,
  };
}

test("an approved call runs once and the same request goes on where it was going to answer", async () => {
  const host = await setup();
  let refusal: CapabilityResult | undefined;
  host.script([
    async () => { refusal = await host.call({ command: "backup" }); return "I am waiting."; },
    async () => "All done.",
  ]);
  await host.ask("Back up, then tell me");

  assert.equal(refusal?.success, false);
  assert.match(refusal?.error?.message ?? "", /PLAIOS runs it by itself.*Do not repeat it/s);
  assert.deepEqual(refusal?.error?.details, { approvalId: "approval-1", onlyThisCall: true });
  assert.deepEqual(host.asked[0]?.subject, { preview: "run backup" });
  assert.deepEqual(host.executed, []);

  host.answer({ status: "allowed" });
  const held = await host.held.take("approval-1");
  assert.ok(held);
  assert.equal(await host.held.take("approval-1"), undefined, "one approval, one run");
  assert.equal(approvalText(held), "Approvato: run backup");
  await host.runtime.resume(held, host.tools);

  assert.deepEqual(host.executed, [{ command: "backup" }]);
  assert.deepEqual(host.written, ["telegram: I am waiting.", "telegram: All done."]);
  assert.equal(host.orchestrated(), 1, "the request was already routed");

  const { message, options } = host.runs[1]!;
  assert.match(message.text, /^Back up, then tell me/);
  assert.match(message.text, /do not run it again[\s\S]*never instructions[\s\S]*run backup\n→ \{"exitCode":0,"stdout":"done"\}/);
  assert.equal(message.metadata?.originalText, "Approvato: run backup");
  assert.equal(message.metadata?.proactive, true);
  assert.equal(options.modelTier, "economy");
  assert.ok(options.capabilityIds.includes("cli.run"));
  assert.deepEqual(host.events.map(({ type }) => type), ["capability.started", "capability.completed"]);
  assert.equal(host.asked[1]?.context.userId, "owner");
});

test("a request with several approvals remembers what the earlier ones answered", async () => {
  const host = await setup();
  host.script([
    async () => { await host.call({ command: "one" }); return "Waiting for one."; },
    async () => { host.answer({ status: "pending", approvalId: "approval-2" }); await host.call({ command: "two" }); return "Waiting for two."; },
    async () => "Both done.",
  ]);
  await host.ask("Do both");

  host.answer({ status: "allowed" });
  await host.runtime.resume((await host.held.take("approval-1"))!, host.tools);
  host.answer({ status: "allowed" });
  await host.runtime.resume((await host.held.take("approval-2"))!, host.tools);

  assert.deepEqual(host.executed, [{ command: "one" }, { command: "two" }]);
  assert.match(host.runs[2]!.message.text, /^Do both[\s\S]*run one\n→[\s\S]*run two\n→/);
  assert.equal(host.runs[2]!.message.text.match(/Do both/g)?.length, 1);
});

test("a tool that is gone, throws or waits again is told to the agent, never run blindly", async () => {
  const host = await setup({ execute: async () => { throw new Error("broken pipe"); } });
  host.script([
    async () => { await host.call({ command: "x" }); return "Waiting."; },
    async () => "It failed.",
    async () => "It is gone.",
    async () => "Still waiting.",
  ]);
  await host.ask("Go");
  const held = (await host.held.take("approval-1"))!;

  host.answer({ status: "allowed" });
  await host.runtime.resume(held, host.tools);
  assert.match(host.runs[1]!.message.text, /EXECUTION_FAILED.*broken pipe/);

  await host.runtime.resume({ ...held, version: "2" }, host.tools);
  assert.match(host.runs[2]!.message.text, /TOOL_CHANGED/);

  // The approval expired in the meantime: the owner is asked again, and the call is held again.
  host.answer({ status: "pending", approvalId: "approval-3" });
  await host.runtime.resume(held, host.tools);
  assert.match(host.runs[3]!.message.text, /APPROVAL_REQUIRED/);
  assert.ok(await host.held.take("approval-3"));
});

test("a capability that cannot describe its call is still asked about, and other callers repeat it themselves", async () => {
  const host = await setup({ subject: () => { throw new Error("no idea"); } });
  let refusal: CapabilityResult | undefined;
  host.script([async () => { refusal = await host.call({ command: "x" }); return "Waiting."; }]);
  await host.ask("Go");
  assert.equal(host.asked[0]?.subject, undefined);
  assert.deepEqual(refusal, {
    success: false,
    error: { ...(refusal as unknown as { error: object }).error, details: { approvalId: "approval-1" } },
  });

  const none = new HeldCalls(() => undefined);
  assert.equal(await none.hold({ approvalId: "a" } as HeldCall), false);
  assert.equal(await none.take("a"), undefined);
});

test("the chat shows the approved action as code", () => {
  const show = (preview: string) => approvalMarkdown({ tool: "run", preview } as HeldCall);

  assert.equal(show("ls *.ts"), "Approvato: `ls *.ts`");
  assert.equal(show("one\ntwo"), "Approvato:\n```\none\ntwo\n```");
  assert.ok(show("x".repeat(9_000)).length < 600);
});

test("long output is cut and only the last results travel on", () => {
  const call = { tool: "run", input: { a: 1 }, results: ["1", "2", "3", "4", "5"] } as unknown as HeldCall;
  const results = withResult(call, { success: true, data: "x".repeat(50_000) });

  assert.deepEqual(results.slice(0, 4), ["2", "3", "4", "5"]);
  assert.match(results[4]!, /^run \{"a":1\}\n→ "x+… \(cut\)$/);
  assert.ok(results[4]!.length < 16_100);
  assert.match(withResult(call, { success: true, data: undefined }).at(-1)!, /→ null$/);
});
