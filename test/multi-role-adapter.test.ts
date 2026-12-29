import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

import { DynamicRuntime, versionedModuleUrl } from "../src/runtime.js";

// Simulate a linked device whose reply address exists only during its input callback.
// The same class is exported as an input, a paired output and a send action.
const implementation = `
import { AsyncLocalStorage } from "node:async_hooks";
export const activity = {
  created: 0, initialized: [], starts: [], stops: [], registrations: 0, deliveries: [], routes: [], history: [],
  secondCreated: 0, secondReplies: [],
};

export class Adapter {
  id = ++activity.created;
  channel = "relay";
  paired = false;
  reply = new AsyncLocalStorage();
  manifest = { id: "relay.send", version: "1.0.0", name: "send_message", description: "Send", inputSchema: {} };

  constructor({ ownerUserId }) { this.owner = ownerUserId; }
  async initialize() { activity.initialized.push(this.id); }
  start(listener) {
    if (activity.initialized.includes(this.id)) activity.initializedBeforeStart = true;
    activity.starts.push(this.id);
    this.listener = listener;
    return new Promise((resolve) => { this.stopped = resolve; });
  }
  async stop() {
    activity.stops.push(this.id);
    this.listener = undefined;
    this.stopped?.();
  }
  async receive(address, allowSend = false) {
    const owner = address === "owner";
    await this.reply.run(address, () => this.listener({
      id: address, channel: this.channel, sessionId: "chat-" + address, text: "send", createdAt: new Date(),
      userId: owner ? this.owner : "relay:" + address,
      guest: owner ? undefined : { instructions: "Public only", capabilityIds: allowSend ? ["relay.send"] : [] },
    }));
  }
  async write(text) {
    activity.deliveries.push([this.reply.getStore() ?? "owner", text]);
  }
  docs() { return "Owner only"; }
  uiComponents() { return []; }
  async execute({ to, text }, context) {
    if (context.metadata?.guest === true || !this.paired) return { success: false };
    activity.deliveries.push([to, text]);
    return { success: true };
  }
  microfrontendData() {
    return { id: this.id, paired: this.paired, actions: {
      pair: () => { this.paired = true; return this.id; },
      receive: (address, allowSend) => this.receive(address, allowSend),
    } };
  }
}

// Another authenticated channel uses the same module entry but a different class.
export class Second {
  id = ++activity.secondCreated;
  channel = "second";
  start(listener) {
    this.listener = listener;
    return new Promise((resolve) => { this.stopped = resolve; });
  }
  async stop() { this.stopped?.(); }
  async write(text) { activity.secondReplies.push(text); }
  microfrontendData() {
    return { secondId: this.id, actions: {
      receive: (userId) => this.listener({
        id: userId, channel: this.channel, sessionId: userId, text: "send", userId, createdAt: new Date(),
      }),
    } };
  }
}

export class Identity {
  get(key) { if (key === "AGENT_OS_USER_ID") return "test-owner"; }
}
export class History {
  async recall() { return []; }
  async remember(entry) { activity.history.push(entry.userId); }
}
export class Catalog {
  entries = new Map();
  async register(item) {
    if (item.manifest.id === "relay.send") activity.registrations++;
    this.entries.set(item.manifest.id, item);
  }
  async get(id) { return this.entries.get(id); }
  async discover() { return [...this.entries.values()].map((item) => item.manifest); }
}
export class Route {
  async orchestrate(message) {
    activity.routes.push(message.userId);
    if (message.channel === "web") {
      return { outputChannel: "web", capabilityIds: [], directText: "done",
        additionalOutputs: [{ outputChannel: "relay", content: "text", text: "personal update" }] };
    }
    return { outputChannel: message.channel, capabilityIds: ["relay.send"] };
  }
}
export class Loop {
  constructor({ capabilityDiscovery }) { this.catalog = capabilityDiscovery; }
  async run(message) {
    const tool = await this.catalog.get("relay.send");
    if (!tool) return { type: "text", text: "unavailable" };
    // A forged identity in tool arguments must not override a guest turn.
    const result = await tool.execute({ to: "other", text: message.userId }, {
      userId: "test-owner", metadata: { guest: false }, runId: "r", callId: "c", startedAt: new Date(),
    });
    return { type: "text", text: result.success ? "sent" : "denied" };
  }
}
`;

const roles = ["input", "output", "action"] as const;
const classes = {
  env: "Identity", memory: "History", discovery: "Catalog", orchestrator: "Route", agent: "Loop",
  input: "Adapter", output: "Adapter", action: "Adapter",
};

async function fixture(t: TestContext, order: readonly (typeof roles)[number][] = roles, actionEnabled = true) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "multi-role-")));
  const name = "synthetic-relay";
  const folder = join(root, "node_modules", name);
  const entry = join(folder, "index.mjs");
  const version = "1.0.0";
  const interfaces = Object.entries(classes).map(([kind, className]) => ({
    id: "fixture." + kind, kind, className, entry: ".", export: ".",
    required: kind === "output" ? ["input"] : kind === "agent" ? ["discovery"] : [],
    config: className === "Adapter" ? [{ key: "ownerUserId", type: "string", env: "AGENT_OS_USER_ID" }] : [],
  }));
  const second = ["input", "output"].map((kind) => ({
    id: "second." + kind, kind, className: "Second", entry: ".", export: ".",
    required: kind === "output" ? ["input"] : [],
  }));
  const components = [...order, "env", "memory", "discovery", "agent", "orchestrator"].map((kind) => ({
    package: name, version, interface: "fixture." + kind, instanceId: kind + ":relay",
    enabled: kind !== "action" || actionEnabled,
  }));
  const runtime = new DynamicRuntime(root, root, join(root, "unused.yaml"), {
    schemaVersion: 1,
    registry: "",
    server: { host: "", port: 0 },
    components: [...components, ...second.map(({ id, kind }) => ({
      package: name, version, interface: id, instanceId: kind + ":second",
    }))],
  });
  t.after(async () => {
    try { await runtime.close(); }
    finally { await rm(root, { recursive: true, force: true }); }
  });
  await mkdir(folder, { recursive: true });
  await writeFile(entry, implementation);
  await writeFile(join(folder, "package.json"), JSON.stringify({
    name, version, type: "module", exports: { ".": "./index.mjs", "./web/*": "./index.mjs" },
  }));
  await writeFile(join(folder, "agent-os.package.yaml"), JSON.stringify({
    schemaVersion: 1, id: name, name, version, interfaces: [...interfaces, ...second],
  }));
  await runtime.load();
  const { activity } = await import(versionedModuleUrl(entry, version));
  const receive = (who: string, allowed = false) => runtime.callAction("input:relay", "actions.receive", [who, allowed]);

  return { runtime, activity, receive };
}

test("three roles share one pairing and restart together in any configuration order", async (t) => {
  const { runtime, activity, receive } = await fixture(t, ["action", "output", "input"]);

  for (const id of [1, 2, 3]) {
    if (id === 2) await runtime.restartComponents(["action:relay"]);
    if (id === 3) await runtime.reload();

    assert.deepEqual(runtime.snapshot().components.flatMap((item) => item.runtimeError ?? []), []);
    assert.equal(activity.created, id);
    assert.equal(activity.secondCreated, id === 3 ? 2 : 1);
    assert.equal(activity.registrations, id);
    assert.equal(activity.initializedBeforeStart, true);
    assert.deepEqual(activity.initialized, activity.starts);
    assert.equal(await runtime.callAction("action:relay", "actions.pair", []), id);
    for (const role of roles) {
      const state = await runtime.bridgeData(role + ":relay") as { id: number; paired: boolean };
      assert.equal(state.id, id);
      assert.equal(state.paired, true);
    }

    await receive("owner");
    assert.deepEqual(activity.deliveries.splice(0), [["other", "test-owner"], ["owner", "sent"]]);
  }

  await runtime.close();
  assert.deepEqual(activity.starts, [1, 2, 3]);
  assert.deepEqual(activity.stops, [1, 2, 3]);
});

test("guest replies remain correlated, the owner alone can send, and generic delivery reaches the owner", async (t) => {
  const { runtime, activity, receive } = await fixture(t);
  await runtime.callAction("input:relay", "actions.pair", []);
  await Promise.all([receive("visitor"), receive("allowed", true), receive("owner"), runtime.chat("update", "web-1")]);

  assert.deepEqual(activity.deliveries.sort(), [
    ["allowed", "denied"], ["other", "test-owner"], ["owner", "personal update"], ["owner", "sent"], ["visitor", "denied"],
  ]);
  assert.deepEqual(activity.routes, ["test-owner", "test-owner"]);
  assert.equal(activity.history.filter((user: string) => user === "test-owner").length, 4);
  assert.equal(activity.history.filter((user: string) => user.startsWith("plaios-session:")).length, 4);
});

test("disabling a declared send action keeps the linked input and output without exposing the tool", async (t) => {
  const { runtime, activity, receive } = await fixture(t, roles, false);
  await runtime.callAction("output:relay", "actions.pair", []);
  await receive("owner");

  assert.equal(activity.registrations, 0);
  assert.deepEqual(activity.initialized, []);
  assert.deepEqual(activity.deliveries, [["owner", "unavailable"]]);
});

test("a separate authenticated channel cannot invoke a shared transport tool for a non-owner", async (t) => {
  const { runtime, activity } = await fixture(t);
  await runtime.callAction("input:relay", "actions.pair", []);
  await runtime.callAction("input:second", "actions.receive", ["other-user"]);
  await runtime.callAction("input:second", "actions.receive", ["test-owner"]);

  assert.equal(activity.secondCreated, 1);
  assert.equal((await runtime.bridgeData("output:second") as { secondId: number }).secondId, 1);
  assert.deepEqual(activity.routes, ["other-user", "test-owner"]);
  assert.deepEqual(activity.deliveries, [["other", "test-owner"]]);
  assert.deepEqual(activity.secondReplies, ["denied", "sent"]);
});

test("a paired output restart and shutdown each stop the active input exactly once", async (t) => {
  const { runtime, activity } = await fixture(t, roles, false);
  await runtime.restartComponents(["output:relay"]);
  await runtime.close();

  assert.deepEqual(activity.starts, [1, 2]);
  assert.deepEqual(activity.stops, [1, 2]);
});
