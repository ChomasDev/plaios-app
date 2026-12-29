import assert from "node:assert/strict";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type {
  ApprovalGate,
  ApprovalRequest,
  Capability,
  CapabilityDiscovery,
  CapabilityExecutionContext,
  CapabilityManifest,
  CapabilityResult,
  EventBus,
  EventInput,
  InputListener,
  InputMessage,
} from "@plaios/core/domain";
import { AgentRuntime } from "../src/agent-runtime.js";
import { CapabilityAccess, type Caller } from "../src/capability-access.js";
import { TurnScope, turns } from "../src/turn-scope.js";

const original = "Read the schedule";

function scope(overrides: Partial<InputMessage> = {}) {
  return new TurnScope({
    id: "request",
    sessionId: "conversation",
    userId: "local",
    channel: "desktop",
    text: "augmented prompt",
    metadata: { originalText: original, device: "mac", room: "office" },
    createdAt: new Date(),
    ...overrides,
  });
}

function request(): CapabilityExecutionContext {
  return {
    runId: "run",
    callId: "call",
    sessionId: "forged",
    userId: "forged",
    startedAt: new Date(),
    metadata: {
      originalText: "forged",
      channel: "forged",
      room: "forged",
      device: "forged",
      guest: false,
      bypassModel: true,
    },
  };
}

function failed(result: CapabilityResult, code: string) {
  assert.equal(result.success, false);
  assert.equal(result.error.code, code);

  return result.error;
}

async function setup(options: {
  kind?: Caller["kind"];
  hostTool?: boolean;
  gate?: ApprovalGate | null;
  manifest?: Partial<CapabilityManifest>;
  predicate?: (text: string) => boolean;
} = {}) {
  const calls: { input: unknown; context: CapabilityExecutionContext }[] = [];
  const events: EventInput[] = [];
  const bus: EventBus = {
    async publish(event) { events.push(event); },
    subscribe() { return () => {}; },
  };
  const registry = new Map<string, Capability>();
  const discovery: CapabilityDiscovery = {
    async register(descriptor) { registry.set(descriptor.manifest.id, descriptor); },
    async get(id) { return registry.get(id); },
    async discover() { return [...registry.values()].map(({ manifest }) => manifest); },
  };
  const access = new CapabilityAccess(discovery, {
    ownerId: () => "local",
    gate: () => options.gate,
    events: () => bus,
  });
  const result = { answer: "secret-result" };
  const components = [{ name: "Schedule", description: "Schedule", props: [] }];
  const implementation: Capability & { administrativeSecret: string } = {
    administrativeSecret: "private",
    manifest: {
      id: "schedule.read",
      name: "schedule_read",
      description: "Read a schedule",
      inputSchema: { type: "object" },
      tags: ["direct-read"],
      version: "1",
      ...options.manifest,
    },
    canHandleReadOnly: options.predicate ?? ((text) => text === original),
    async initialize() { assert.fail("A consumer cannot initialize another component"); },
    docs: () => "Schedule help",
    uiComponents: () => components,
    async execute(input, context) {
      calls.push({ input, context });

      return { success: true, data: result };
    },
  };
  const target = new AbortController();
  const caller = new AbortController();
  await access.register(implementation, target.signal, options.hostTool ? "host" : "component");

  const catalog = access.forComponent({
    kind: options.kind ?? "agent",
    instanceId: "caller",
    signal: caller.signal,
    channel: () => "voice-live",
  });
  const tool = await catalog.get(implementation.manifest.id);
  assert.ok(tool);

  return {
    access, catalog, implementation, registry, tool, caller, target,
    calls, events, bus, result, components,
  };
}

test("discovery receives an immutable descriptor and consumers cannot register or borrow instances", async () => {
  const { access, catalog, tool, implementation, registry, calls, components, target } = await setup();
  const descriptor = registry.get(tool.manifest.id)!;
  assert.ok(Object.isFrozen(catalog));
  assert.deepEqual(Object.keys(catalog).sort(), ["discover", "get"]);
  assert.notEqual(tool, descriptor);

  for (const exposed of [tool, descriptor]) {
    assert.notEqual(exposed, implementation);
    assert.ok(Object.isFrozen(exposed));
    assert.ok(Object.isFrozen(exposed.manifest.inputSchema));
    assert.equal("administrativeSecret" in exposed, false);
    assert.equal("initialize" in exposed, false);
    assert.equal(exposed.docs(), "Schedule help");
    assert.notEqual(exposed.uiComponents()[0], components[0]);
  }

  implementation.manifest.description = "changed";
  assert.equal((await catalog.discover())[0]?.description, "Read a schedule");
  assert.equal(await catalog.get("schedule.read", "wrong-version"), undefined);
  failed(await descriptor.execute({}, request()), "NOT_EXECUTABLE");
  assert.equal(calls.length, 0);

  await access.register(implementation, target.signal);
  await assert.rejects(access.register({ ...implementation }, target.signal), /duplicate/i);
  await assert.rejects(access.register({
    ...implementation,
    manifest: { ...implementation.manifest, id: "other" },
  }, target.signal), /duplicate/i);

  registry.set("forged", { ...implementation, manifest: { ...implementation.manifest, id: "forged" } });
  assert.equal(await catalog.get("forged"), undefined);
  assert.deepEqual((await catalog.discover()).map(({ id }) => id), ["schedule.read"]);
});

test("orchestrators cannot run tools and agents need a live turn", async () => {
  const { tool, calls } = await setup();
  const turn = scope();
  failed(await tool.execute({}, request()), "FORBIDDEN");

  const orchestrator = await setup({ kind: "orchestrator" });
  failed(await turns.run(turn, () => orchestrator.tool.execute({}, request())), "FORBIDDEN");
  turn.complete();
  failed(await turns.run(turn, () => tool.execute({}, request())), "INACTIVE");
  assert.equal(calls.length + orchestrator.calls.length, 0);
});

test("host tools and display tools stay private even if a transport includes them in its guest list", async () => {
  for (const settings of [{ hostTool: true }, { manifest: { permissions: ["display.present"] } }]) {
    const { tool, calls } = await setup({ kind: "input", ...settings });
    const guest = { instructions: "Read only", capabilityIds: [tool.manifest.id] };

    failed(await turns.run(scope({ guest }), () => tool.execute({}, request())), "FORBIDDEN");
    failed(await tool.execute({}, { ...request(), userId: undefined, metadata: { guest: true } }), "FORBIDDEN");
    assert.equal(calls.length, 0);
  }
});

test("guest allowlists and identity come from the input even for nested calls", async () => {
  for (const kind of ["agent", "action"] as const) {
    const { tool, calls, events, bus } = await setup({ kind });
    const guest = { instructions: "Public answers only", capabilityIds: [] as string[] };
    const locked = scope({ guest, userId: "visitor" });
    guest.capabilityIds.push(tool.manifest.id);
    failed(await turns.run(locked, () => tool.execute({}, request())), "FORBIDDEN");

    const flagged = scope({ metadata: { guest: true } });
    failed(await turns.run(flagged, () => tool.execute({}, request())), "FORBIDDEN");

    const permitted = scope({ guest, userId: "visitor" });
    const result = await turns.run(permitted, () => tool.execute({}, request()));
    assert.equal(result.success, true);
    assert.equal(calls.length, 1);
    const { context } = calls[0]!;
    assert.equal(context.userId, "visitor");
    assert.equal(context.sessionId, "conversation");
    assert.equal(context.metadata?.guest, true);
    assert.notEqual(context.metadata?.channel, "forged");
    assert.notEqual(context.metadata?.originalText, "forged");

    permitted.complete(bus);
    await Promise.resolve();
    assert.deepEqual(events.map(({ type }) => type), ["capability.completed", "turn.completed"]);
    assert.ok(events.every((event) => event.userId === undefined));
  }
});

test("only the designated direct read can satisfy the gate, with the original input and positive predicate", async () => {
  const decisions: ApprovalRequest[] = [];
  const gate: ApprovalGate = {
    async authorize(entry) {
      decisions.push(entry);

      return { status: "allowed" };
    },
  };
  const { tool } = await setup({ gate });
  const turn = scope();
  const run = (input: unknown) => turns.run(turn, () => tool.execute(input, request()));

  await run({ text: original });
  turn.directReads.add(tool.manifest.id);
  await run({ text: original, history: [] });
  await run({ text: original + " now" });
  await run({ text: original, action: "delete" });

  const guest = scope({ guest: { instructions: "Read only", capabilityIds: [tool.manifest.id] } });
  guest.directReads.add(tool.manifest.id);
  await turns.run(guest, () => tool.execute({ text: original }, request()));

  for (const variant of [
    { predicate: () => false },
    { manifest: { tags: [] } },
    { kind: "action" as const },
  ]) {
    const other = await setup({ gate, ...variant });
    await turns.run(turn, () => other.tool.execute({ text: original }, request()));
  }

  assert.deepEqual(decisions.map(({ verifiedRead }) => verifiedRead), [
    false, true, false, false, false, false, false, false,
  ]);
  assert.equal(decisions[1]?.context.metadata?.originalText, original);
  assert.equal(decisions[1]?.context.metadata?.device, "mac");
  assert.equal(decisions[1]?.context.metadata?.room, "office");
});

test("a protected tool fails closed for missing, unavailable, throwing, pending and denying gates", async () => {
  const denied = "APPROVAL_DENIED";
  const pending = "APPROVAL_REQUIRED";
  const cases: { gate?: ApprovalGate | null; code: string; required?: boolean }[] = [
    { code: denied, required: true },
    { gate: null, code: denied },
    { gate: { async authorize() { throw new Error("secret-gate-error"); } }, code: denied },
    { gate: { async authorize() { return { status: "pending", approvalId: "approval-1" }; } }, code: pending },
    { gate: { async authorize() { return { status: "denied", reason: "Refused" }; } }, code: denied },
  ];

  for (const { gate, code, required } of cases) {
    const { tool, calls, events } = await setup({ gate, manifest: { execution: { requiresApproval: required } } });
    const result = await turns.run(scope(), () => tool.execute({ secret: "secret-input" }, request()));
    const error = failed(result, code);
    assert.equal(error.retryable, false);

    if (code === pending) assert.deepEqual(error.details, { approvalId: "approval-1" });

    assert.equal(calls.length, 0);
    assert.equal(events[0]?.type, "capability.failed");
    assert.equal(events[0]?.data?.errorCode, code);
    assert.doesNotMatch(JSON.stringify(events), /secret-|approval-1/);
    assert.doesNotMatch(JSON.stringify(error), /secret-gate-error/);
  }
});

test("approval locks a detached input and context, with minimal usage events and a detached result", async () => {
  let allow!: () => void;
  const waiting = new Promise<void>((resolve) => { allow = resolve; });
  let approval: ApprovalRequest | undefined;
  const fixture = await setup({
    manifest: { execution: { requiresApproval: true } },
    gate: {
      async authorize(entry) {
        approval = entry;
        await waiting;

        return { status: "allowed" };
      },
    },
  });
  const turn = scope();
  const input = { payload: { text: "secret-input" } };
  const context = request();
  const running = turns.run(turn, () => fixture.tool.execute(input, context));
  input.payload.text = "replacement";
  context.userId = "replacement";
  assert.deepEqual(approval?.input, { payload: { text: "secret-input" } });
  assert.equal(approval?.context.userId, "local");
  allow();

  const result = await running;
  assert.equal(result.success, true);
  assert.notEqual(result.data, fixture.result);
  assert.equal(fixture.calls.length, 1);
  assert.deepEqual(fixture.calls[0]?.input, approval?.input);
  assert.notEqual(fixture.calls[0]?.input, approval?.input);
  assert.equal(fixture.calls[0]?.context.userId, "local");
  assert.equal(fixture.calls[0]?.context.metadata?.channel, "desktop");

  turn.run.error = "secret-runtime-error";
  turn.complete(fixture.bus);
  await Promise.resolve();
  assert.equal(turn.tools.length, 1);
  assert.equal(turn.run.toolCalls, 1);
  assert.deepEqual(fixture.events.map(({ type }) => type), ["capability.completed", "turn.completed"]);
  assert.ok(fixture.events.every((event) => event.correlationId === turn.id));
  assert.doesNotMatch(JSON.stringify([fixture.events, turn.tools]), /secret-|Read the schedule|augmented prompt/);
});

test("revoking a caller, target or turn during authorization prevents execution after the grant", async () => {
  for (const lifetime of ["caller", "target", "turn"] as const) {
    let allow!: () => void;
    const waiting = new Promise<void>((resolve) => { allow = resolve; });
    const fixture = await setup({
      gate: {
        async authorize() {
          await waiting;

          return { status: "allowed" };
        },
      },
    });
    const turn = scope();
    const running = turns.run(turn, () => fixture.tool.execute({}, request()));

    if (lifetime === "turn") turn.complete();
    else fixture[lifetime].abort();

    allow();
    failed(await running, "ABORTED");
    assert.equal(fixture.calls.length, 0);
  }
});

test("a reload revokes old handles and only the fresh implementation serves requests", async () => {
  const { target, caller, access, catalog, implementation, tool, calls, registry } = await setup({ kind: "input" });
  target.abort();
  assert.equal(await catalog.get(tool.manifest.id), undefined);
  assert.deepEqual(await catalog.discover(), []);
  assert.equal(tool.canHandleReadOnly?.(original), false);
  for (const handle of [tool, registry.get(tool.manifest.id)!]) {
    assert.throws(() => handle.docs(), { name: "AbortError" });
    assert.throws(() => handle.uiComponents(), { name: "AbortError" });
  }

  failed(await tool.execute({}, request()), "INACTIVE");

  await access.register({
    ...implementation,
    async execute(_input, context) {
      return { success: true, data: context.metadata?.channel };
    },
  }, new AbortController().signal);
  const fresh = await catalog.get(tool.manifest.id);
  assert.ok(fresh);
  assert.deepEqual(await fresh.execute({}, { ...request(), userId: "local" }), { success: true, data: "voice-live" });
  failed(await tool.execute({}, request()), "INACTIVE");
  assert.equal(calls.length, 0);

  caller.abort();
  assert.throws(() => fresh.docs(), { name: "AbortError" });
  assert.throws(() => fresh.uiComponents(), { name: "AbortError" });
  await assert.rejects(catalog.discover(), { name: "AbortError" });
  await assert.rejects(catalog.get(tool.manifest.id), { name: "AbortError" });
  failed(await fresh.execute({}, request()), "INACTIVE");
});

test("the runtime designates only a single direct capability, excluding protocol expansions and guests", async (t) => {
  const reads: boolean[] = [];
  const { tool, calls } = await setup({
    gate: {
      async authorize(entry) {
        reads.push(entry.verifiedRead === true);

        return entry.verifiedRead ? { status: "allowed" } : { status: "denied", reason: "Needs approval" };
      },
    },
  });
  let send!: InputListener;
  const runtime = new AgentRuntime({
    ownerId: "local",
    inputs: [{
      channel: "desktop",
      async start(listener) { send = listener; },
      async stop() {},
    }],
    outputs: [
      { channel: "desktop", async write() {} },
      { channel: "companion", companion: true, async write() { assert.fail("Companion used as primary"); } },
    ],
    memory: {
      async recall() { return []; },
      async remember() {},
      async get() { return undefined; },
      async forget() { return false; },
      async clear() { return 0; },
    },
    orchestrator: {
      async orchestrate(message, outputs) {
        assert.deepEqual(outputs.map(({ channel }) => channel), ["desktop"]);
        assert.equal("write" in outputs[0]!, false);

        return {
          capabilityIds: message.id === "multiple" ? [tool.manifest.id, "other"] : [tool.manifest.id],
          outputChannel: "desktop",
          bypassModel: message.id !== "model",
        };
      },
    },
    agentLoop: {
      async run(message) {
        await tool.execute({ text: message.metadata?.originalText }, request());

        return { type: "text", text: "done" };
      },
    },
  });
  runtime.start();
  t.after(() => runtime.stop());

  for (const id of ["direct", "multiple", "model", "protocol", "guest"]) {
    await send({
      ...scope().origin,
      id,
      text: original,
      metadata: id === "protocol" ? { protocolTrigger: "macro" } : undefined,
      guest: id === "guest" ? { instructions: "Public only", capabilityIds: [tool.manifest.id] } : undefined,
    });
  }

  assert.deepEqual(reads, [true, false, false, false, false]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.context.userId, "local");
});

test("background callers cannot nominate another owner or smuggle device and attachment fields", async () => {
  for (const kind of ["input", "action"] as const) {
    const { tool, calls } = await setup({ kind });
    failed(await tool.execute({}, request()), "FORBIDDEN");
    failed(await tool.execute({}, { ...request(), userId: undefined }), "FORBIDDEN");
    const context = {
      ...request(),
      userId: "local",
      metadata: { ...request().metadata, admin: true, attachments: [{ path: "hidden" }] },
    };
    assert.ok((await tool.execute({}, context)).success);

    const data = calls[0]?.context.metadata;
    assert.equal(data?.channel, kind === "input" ? "voice-live" : "caller");
    assert.equal(data?.originalText, kind === "input" ? "forged" : undefined);
    assert.equal(data?.device, kind === "input" ? "forged" : undefined);
    assert.equal(data?.bypassModel, false);
    assert.equal(data?.admin, undefined);
    assert.equal(data?.attachments, undefined);
  }
});

test("voice guest scope cannot reach the owner in nested tools or use a display", async () => {
  const { tool, implementation, events } = await setup({ kind: "input" });
  const guest = { ...request(), userId: undefined, metadata: { guest: true } };
  const nested = await setup({ kind: "action" });
  implementation.execute = async () => {
    assert.ok(turns.getStore()?.origin.guest);
    failed(await nested.tool.execute({}, { ...request(), userId: "local" }), "FORBIDDEN");

    return { success: false, error: { code: "failed with private payload", message: "private" } };
  };

  assert.equal((await tool.execute({}, guest)).success, false);
  assert.equal(events[0]?.data?.errorCode, "TOOL_FAILURE");
  assert.equal(events[0]?.userId, undefined);
  assert.doesNotMatch(JSON.stringify(events), /private/);
  const display = await setup({ kind: "input", manifest: { permissions: ["display.present"] } });
  failed(await display.tool.execute({}, guest), "FORBIDDEN");
  failed(await tool.execute({}, { ...guest, userId: "local" }), "FORBIDDEN");
});

test("owner operations and mixed read/write capabilities check the exact field before any call", async () => {
  const execution = {
    ownerOnly: true,
    approvalUnless: { field: "operation" as const, values: ["list", "get"] },
  };
  const { tool, calls } = await setup({ manifest: { execution } });
  const invoke = (input: unknown, turn = scope()) => turns.run(turn, () => tool.execute(input, request()));

  assert.equal((await invoke({ operation: "get" })).success, true);
  assert.equal((await invoke({ operation: "list" })).success, true);
  for (const input of [
    null, [], {}, { action: "list" }, { operation: "write" }, { operation: ["get"] },
    { operation: "Get" }, { operation: "list " }, { operation: "edit", requiresApproval: false },
  ]) failed(await invoke(input), "APPROVAL_DENIED");

  for (const turn of [
    scope({ userId: "another" }), scope({ userId: undefined }), scope({ metadata: { anonymous: true } }),
    scope({ guest: { instructions: "test", capabilityIds: [tool.manifest.id] } }),
  ]) failed(await invoke({ operation: "get" }, turn), "FORBIDDEN");

  assert.equal(calls.length, 2);
  const forced = await setup({ manifest: { execution: { ...execution, requiresApproval: true } } });

  failed(await turns.run(scope(), () => forced.tool.execute({ operation: "list" }, request())), "APPROVAL_DENIED");
  const decisions: ApprovalRequest[] = [];
  const guarded = await setup({
    manifest: { execution },
    gate: { async authorize(entry) { decisions.push(entry); return { status: "allowed" }; } },
  });

  for (const operation of ["list", "save", "list"]) {
    await turns.run(scope(), () => guarded.tool.execute({ operation }, request()));
  }
  assert.deepEqual(decisions.map((entry) => entry.manifest.execution?.requiresApproval), [false, true, false]);
  assert.equal(guarded.tool.manifest.execution?.requiresApproval, undefined);
});

test("only the chosen tool receives revocable copies of the owner's approved images, never file paths", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "plaios-attachment-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const path = join(root, "first.png");
  const first = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
  const next = Buffer.concat([first, Buffer.from("changed")]);
  await writeFile(path, first);
  const attachments: InputMessage["attachments"] = [{ type: "image", path, mediaType: "image/png" }];
  const decisions: ApprovalRequest[] = [];
  const permission = { permissions: ["attachments.read"] };
  const target = await setup({
    manifest: permission,
    gate: {
      async authorize(entry) {
        decisions.push(entry);
        await writeFile(path, next);

        return { status: "allowed" };
      },
    },
  });
  const image = async () => turns.run(scope({ attachments }), () => target.tool.execute({}, {
    ...request(), metadata: { attachments: [{ path: "made-up" }] },
  }));

  for (const bytes of [first, next, next]) {
    target.implementation.execute = async (_input, context) => {
      const reader = context.attachments;
      assert.ok(reader);
      assert.ok(Object.isFrozen(reader));
      assert.deepEqual(Object.keys(reader), ["readImage"]);
      assert.equal(context.metadata?.attachments, undefined);
      assert.ok(!JSON.stringify(context).includes(path));
      for (const index of [0, -1, 1.5, 2]) assert.equal(await reader.readImage(index), undefined);

      const answer = await reader.readImage(1);
      assert.ok(answer);
      assert.equal(answer.mediaType, "image/png");
      assert.deepEqual(Buffer.from(answer.bytes), bytes);
      answer.bytes.fill(0);
      assert.deepEqual(Buffer.from((await reader.readImage(1))!.bytes), bytes);
      target.calls.push({ context, input: {} });

      return { success: true, data: {} };
    };
    assert.equal((await image()).success, true);
    await assert.rejects(target.calls.at(-1)!.context.attachments!.readImage(1), /expired/);
  }
  assert.match(decisions[0]!.attachmentDigest!, /^[a-f0-9]{64}$/);
  assert.notEqual(decisions[0]?.attachmentDigest, decisions[1]?.attachmentDigest);
  assert.equal(decisions[1]?.attachmentDigest, decisions[2]?.attachmentDigest);
  assert.ok(decisions.every((item) => !item.context.attachments && !JSON.stringify(item).includes(path)));

  const ordinary = await setup();
  await turns.run(scope({ attachments }), () => ordinary.tool.execute({}, request()));
  assert.equal(ordinary.calls[0]?.context.attachments, undefined);
  assert.equal(ordinary.calls[0]?.context.metadata?.attachments, undefined);

  const nested = await setup({ kind: "action", manifest: permission });
  await turns.run(scope({ attachments }), () => nested.tool.execute({}, request()));
  assert.equal(nested.calls[0]?.context.attachments, undefined);
  failed(await turns.run(scope({ attachments, userId: "other" }), () => target.tool.execute({}, request())), "FORBIDDEN");
  await writeFile(path, "plain text, not an image");
  failed(await image(), "INVALID_ATTACHMENT");

  const link = join(root, "link.png");
  await writeFile(path, first);
  await symlink(path, link);
  const substitution = scope({ attachments: [{ type: "image", path: link }] });
  failed(await turns.run(substitution, () => target.tool.execute({}, request())), "INVALID_ATTACHMENT");
  assert.equal(decisions.length, 3);
});
