import assert from "node:assert/strict";
import test from "node:test";
import type {
  Database,
  DatabaseProvider,
  DomainEvent,
  Environment,
  EventBus,
  EventBusProvider,
  EventHandler,
  EventInput,
  MainDirectory,
  Memory,
  MemoryEntry,
  MemoryQuery,
  System1,
  System2,
} from "@plaios/core/domain";
import { componentOptions, type ComponentServices } from "../src/component-options.js";
import { MainRegistry } from "../src/main-directory.js";
import { TurnScope, turns } from "../src/turn-scope.js";
import type { DynamicManifestInterface } from "../src/types.js";

const definition = { package: "fixture", interface: "fixture.action", instanceId: "action:one" };

function options(
  overrides: Partial<DynamicManifestInterface>,
  services: Partial<ComponentServices> = {},
  signal = new AbortController().signal,
  config: Record<string, unknown> = {},
) {
  return componentOptions({
    id: definition.interface,
    kind: "action",
    name: "Fixture",
    entry: ".",
    export: ".",
    ...overrides,
  }, { ...definition, config }, {
    ownerId: "local",
    projectRoot: "/project",
    providers: [],
    main: { async summaries() { return []; } },
    ...services,
  }, signal);
}

function fixtureEnvironment() {
  const values: Record<string, string> = {
    PUBLIC_NAME: "Pat",
    API_TOKEN: "declared",
    PRIVATE_TOKEN: "private",
  };
  const reads: string[] = [];
  const env: Environment & { values: typeof values } = {
    values,
    get(key) {
      reads.push(key);

      return this.values[key];
    },
    getRequired(key) {
      const result = this.get(key);
      if (result === undefined) {
        throw new Error("Missing");
      }

      return result;
    },
    getOrDefault(key, fallback) { return this.get(key) ?? fallback; },
    has(key) { return this.get(key) !== undefined; },
    getAll() { return { ...this.values }; },
  };

  return { env, reads };
}

test("only declared environment keys and config bindings are readable, including through getAll", () => {
  const { env, reads } = fixtureEnvironment();
  const controller = new AbortController();
  const result = options({
    required: ["env"],
    environmentKeys: ["PUBLIC_NAME"],
    config: [{ key: "token", env: "API_TOKEN", type: "secret" }],
  }, { env, providers: [env] }, controller.signal);
  const view = result.env as Environment;

  assert.ok(Object.isFrozen(view));
  assert.notEqual(view, env);
  assert.equal("values" in view, false);
  assert.equal("providers" in result, false);
  assert.equal(result.token, "declared");
  assert.equal(view.getRequired("PUBLIC_NAME"), "Pat");
  assert.equal(view.has("PRIVATE_TOKEN"), false);
  assert.equal(view.get("PRIVATE_TOKEN"), undefined);
  assert.equal(view.getOrDefault("PRIVATE_TOKEN", "fallback"), "fallback");
  assert.throws(() => view.getRequired("PRIVATE_TOKEN"), /undeclared/i);
  assert.deepEqual(view.getAll(), { PUBLIC_NAME: "Pat", API_TOKEN: "declared" });
  assert.equal(reads.includes("PRIVATE_TOKEN"), false);

  controller.abort();
  assert.throws(() => view.get("PUBLIC_NAME"), { name: "AbortError" });
  assert.throws(() => view.getAll(), { name: "AbortError" });
});

test("environment composition gets revocable source views without the provider's private state", () => {
  const { env } = fixtureEnvironment();
  const controller = new AbortController();
  const result = options({ kind: "env", required: ["env"] }, { providers: [env] }, controller.signal);
  const [provider] = result.providers as Environment[];

  assert.equal(result.env, undefined);
  assert.notEqual(provider, env);
  assert.equal("values" in provider, false);
  assert.equal(provider.getRequired("PUBLIC_NAME"), "Pat");

  controller.abort();
  assert.throws(() => provider.getAll(), { name: "AbortError" });
});

test("composing a source hides every host administration key and returns a copy", () => {
  const { env, reads } = fixtureEnvironment();

  env.values.PLAIOS_ADMIN_TOKEN = "private";
  env.values.plaios_admin_origin = "private";

  const result = options({ kind: "env", required: ["env"] }, { providers: [env] });
  const [provider] = result.providers as Environment[];

  for (const name of ["PLAIOS_ADMIN_TOKEN", "plaios_admin_origin"]) {
    assert.equal(provider.has(name), false);
    assert.equal(provider.get(name), undefined);
    assert.throws(() => provider.getRequired(name), /undeclared/i);
    assert.equal(provider.getOrDefault(name, "fallback"), "fallback");
    assert.equal(Object.hasOwn(provider.getAll(), name), false);
    assert.equal(reads.includes(name), false);
  }

  provider.getAll().PUBLIC_NAME = "overwritten";
  assert.equal(provider.get("PUBLIC_NAME"), "Pat");
});

test("config fields honor an installed environment that omitted a process variable", () => {
  const { env } = fixtureEnvironment();
  const result = options({ config: [{ key: "path", env: "PATH", default: "fallback" }] }, { env });

  assert.equal(result.path, "fallback");
});

test("host keys and admin variables cannot be supplied by a config field or an instance", () => {
  for (const key of [
    "__proto__", "constructor", "prototype", "database", "env", "providers", "memory",
    "system1", "system2", "economyModel", "capabilityDiscovery", "discovery", "main",
    "approvals", "events", "ownerId", "contextProviders", "signal", "cwd",
  ]) {
    assert.throws(() => options({}, {}, undefined, { [key]: "fake" }), /reserved/i);
    assert.throws(() => options({ config: [{ key, default: "fake" }] }), /reserved/i);
  }

  for (const key of ["PLAIOS_ADMIN_TOKEN", "plaios_admin_token", "BAD NAME", "X=1"]) {
    assert.throws(() => options({ environmentKeys: [key] }), /environment key/i);
    assert.throws(() => options({ config: [{ key: "value", env: key }] }), /environment key/i);
  }

  assert.throws(() => options({ required: ["database"] }), /missing required/i);
  assert.throws(() => options({ required: ["input"] }), /paired output/i);
  assert.throws(() => options({ optional: ["internal"] }), /unknown/i);
  assert.equal(options({ optional: ["memory"] }).memory, undefined);
});

test("the database is scoped to the instance exactly once, with no route to another namespace", async () => {
  const scopes: string[] = [];
  const provider: DatabaseProvider = {
    scope(namespace) {
      scopes.push(namespace);
      const database: Database & { provider: DatabaseProvider } = {
        provider: this,
        namespace,
        async init() {},
        async add(_table, value) { return value; },
        async get() { throw new Error("Not used"); },
        async set(_table, _id, value) { return value; },
        async update() { return undefined; },
        async delete() { return 0; },
      };

      return database;
    },
    async close() { assert.fail("Consumers cannot close the database provider."); },
  };
  const controller = new AbortController();
  const services = { database: provider };
  const unused = options({}, services);
  assert.equal(unused.database, undefined);
  assert.deepEqual(scopes, []);

  const result = options({ required: ["database"] }, services, controller.signal);
  const view = result.database as Database;
  assert.ok(Object.isFrozen(view));
  assert.deepEqual(scopes, ["action-one"]);
  assert.equal(view.namespace, "action-one");
  assert.deepEqual(Object.keys(view).sort(), ["add", "delete", "get", "init", "namespace", "set", "update"]);
  assert.deepEqual(await view.add("notes", { text: "note" }), { text: "note" });

  controller.abort();
  await assert.rejects(async () => view.delete("notes", "id"), { name: "AbortError" });
});

test("memory and model views export only their ports and expire with their consumer", async () => {
  const memory: Memory & { admin: string } = {
    admin: "private",
    async remember() {},
    async get() { return undefined; },
    async recall() { return []; },
    async forget() { return false; },
    async clear() { return 0; },
    async close() { assert.fail("Memory lifecycle belongs to the host"); },
  };
  const model: System2 & { secret: string } = {
    secret: "private",
    provider: "local",
    model: "fake",
    settings: { temperature: 0.1 },
    async ask() { return { result: { noul: 1 } }; },
    async processInput() { return { type: "text", text: "ok" }; },
    async processWithFunctions() { return { type: "text", text: "ok" }; },
    async functionCall() { throw new Error("Not used"); },
  };
  const controller = new AbortController();
  const services = { memory, system1: model, system2: model };
  const result = options({ required: ["memory", "system1", "system2"] }, services, controller.signal);
  const store = result.memory as Memory;
  const fast = result.system1 as System1;
  const full = result.system2 as System2;
  for (const view of [store, fast, full]) {
    assert.ok(Object.isFrozen(view));
    assert.equal("close" in view || "secret" in view || "admin" in view, false);
  }

  assert.equal("processInput" in fast, false);
  assert.equal(result.model, full);
  assert.notEqual(full.settings, model.settings);
  assert.ok(Object.isFrozen(full.settings));
  assert.deepEqual(await store.recall(), []);
  assert.deepEqual(await full.processInput("test"), { type: "text", text: "ok" });

  const turn = new TurnScope({ id: "1", sessionId: "s", channel: "test", text: "test", createdAt: new Date() });
  await turns.run(turn, () => fast.ask({}, {}));
  assert.equal(turn.run.modelCalls, 1);
  assert.equal(turn.run.estimatedTokens, true);

  const configured = options({
    required: ["system2"],
    config: [{ key: "model", default: "configured-id" }],
  }, services);
  assert.equal(configured.model, "configured-id");

  controller.abort();
  await assert.rejects(async () => store.recall(), { name: "AbortError" });
  await assert.rejects(async () => fast.ask({}, {}), { name: "AbortError" });
  await assert.rejects(async () => full.processInput("test"), { name: "AbortError" });
});

test("Main summaries are opt-in, owner-scoped, exclude the caller and expire on reload", async () => {
  const registry = new MainRegistry(() => [
    { instanceId: definition.instanceId, contributor: { async mainSummary() { return { title: "Self" }; } } },
    { instanceId: "other", contributor: { async mainSummary() { return { title: "Other" }; } } },
  ], () => "local");
  const controller = new AbortController();
  const services = { main: registry.forComponent(definition.instanceId, controller.signal) };
  assert.equal(options({}, services).main, undefined);

  const result = options({ required: ["main"] }, services, controller.signal);
  const main = result.main as MainDirectory;
  assert.ok(Object.isFrozen(main));
  assert.deepEqual(Object.keys(main), ["summaries"]);
  assert.deepEqual(await main.summaries({ userId: "another" }), []);
  assert.deepEqual((await main.summaries({ userId: "local" })).map((entry) => entry.instanceId), ["other"]);

  controller.abort();
  await assert.rejects(main.summaries({ userId: "local" }), { name: "AbortError" });
});

function eventsFixture() {
  const events: EventInput[] = [];
  const handlers = new Set<EventHandler>();
  const scopes: string[] = [];
  const eventsProvider: EventBusProvider = {
    scope(source) {
      scopes.push(source);

      return this;
    },
    async publish(event) {
      assert.equal(turns.getStore(), undefined);
      events.push(event);
    },
    subscribe(_type, handler) {
      handlers.add(handler);

      return () => { handlers.delete(handler); };
    },
  };
  const controller = new AbortController();
  const view = (kind: "approvals" | "action") => {
    const result = options({ kind, required: ["events"] }, { events: eventsProvider }, controller.signal);

    return result.events as EventBus;
  };

  return { view, events, handlers, scopes, controller };
}

test("only the gate can publish approvals and no plugin may forge host events, even with whitespace", async () => {
  const { view, events, scopes } = eventsFixture();
  const plugin = view("action");
  const gate = view("approvals");
  assert.deepEqual(scopes, [definition.instanceId, definition.instanceId]);
  assert.equal("scope" in plugin, false);

  for (const bus of [plugin, gate]) {
    for (const type of ["turn.completed", "CAPABILITY.failed", " turn.completed", "\tcapability.failed\n"]) {
      await assert.rejects(bus.publish({ type }), /event type/i);
    }
  }

  for (const type of ["approval.granted", "APPROVAL.denied", "  approval.granted", "\tapproval.granted"]) {
    await assert.rejects(plugin.publish({ type }), /event type/i);
  }

  assert.deepEqual(events, []);
  await gate.publish({ type: "approval.granted" });
  assert.deepEqual(events, [{ type: "approval.granted" }]);
});

test("event publishers and subscribers receive isolated data outside the turn and are revoked together", async () => {
  const { view, controller, handlers, events } = eventsFixture();
  const bus = view("action");
  const turn = new TurnScope({ id: "1", sessionId: "s", channel: "test", text: "test", createdAt: new Date() });
  const input = { type: "project.changed", data: { title: "before" } };
  const sent = turns.run(turn, () => bus.publish(input));
  input.data.title = "after";
  await sent;
  assert.equal(events[0]?.data?.title, "before");

  const received: DomainEvent[] = [];
  const unsubscribe = bus.subscribe(input.type, (event) => {
    assert.equal(turns.getStore(), undefined);
    received.push(event);
  });
  const [deliver] = handlers;
  const event = { ...input, id: "event", at: new Date().toISOString(), source: "fixture" };
  await turns.run(turn, () => deliver(event));
  assert.deepEqual(received, [event]);
  assert.notEqual(received[0]?.data, event.data);

  controller.abort();
  unsubscribe();
  assert.equal(handlers.size, 0);
  await deliver(event);
  assert.equal(received.length, 1);
  await assert.rejects(bus.publish(input), { name: "AbortError" });
  assert.throws(() => bus.subscribe("*", () => {}), { name: "AbortError" });
});

test("memory scopes reads, updates and deletion to the current identity and closes access to guests", async () => {
  const local: MemoryEntry = {
    id: "local-note",
    userId: "local",
    kind: "semantic",
    content: "private",
    createdAt: new Date(),
  };
  const foreign = { ...local, id: "foreign-note", userId: "other" };
  const entries = new Map([[local.id, local], [foreign.id, foreign]]);
  const queries: MemoryQuery[] = [];
  const memory: Memory = {
    async get(id) { return entries.get(id); },
    async remember(entry) { entries.set(entry.id, entry); },
    async recall(query = {}) {
      queries.push(query);

      // Deliberately return both users' records to verify host-side filtering.
      return [...entries.values()];
    },
    async forget(id) { return entries.delete(id); },
    async clear(query = {}) {
      queries.push(query);

      return 1;
    },
  };
  const view = options({ required: ["memory"] }, { memory }).memory as Memory;

  assert.deepEqual(await view.recall(), [local]);
  assert.notEqual(await view.get(local.id), local);
  assert.equal(await view.get(foreign.id), undefined);
  assert.deepEqual(await view.recall({ userId: "other" }), []);
  assert.equal(await view.clear({ userId: "other" }), 0);
  assert.equal(await view.forget(foreign.id), false);
  await assert.rejects(view.remember(foreign));
  await assert.rejects(view.remember({ ...foreign, userId: "local" }));
  assert.equal(entries.get(foreign.id), foreign);

  await view.remember({ ...local, id: "new", userId: undefined });
  assert.equal(entries.get("new")?.userId, "local");
  assert.equal(await view.forget("new"), true);
  assert.equal(await view.clear(), 1);
  assert.deepEqual(queries, [{ userId: "local" }, { userId: "local" }]);

  const turn = new TurnScope({
    id: "request",
    sessionId: "session",
    channel: "test",
    userId: "other",
    text: "hello",
    createdAt: new Date(),
  });
  assert.deepEqual(await turns.run(turn, () => view.recall()), [foreign]);
  turn.complete();
  const guest = new TurnScope({ ...turn.origin, guest: { instructions: "Public only" } });

  for (const blocked of [turn, guest]) {
    await turns.run(blocked, async () => {
      assert.deepEqual(await view.recall({ userId: "local" }), []);
      assert.equal(await view.get(foreign.id), undefined);
      assert.equal(await view.clear(), 0);
      assert.equal(await view.forget(foreign.id), false);
      await assert.rejects(view.remember(foreign));
    });
  }

  assert.equal(queries.length, 3);
  assert.equal(entries.get(foreign.id), foreign);
});

test("routing, nested providers and agent reports are each counted once", async () => {
  const turn = new TurnScope({ id: "1", userId: "local", sessionId: "s", channel: "test", text: "test", createdAt: new Date() });
  const model: System2 = {
    provider: "local",
    model: "fixture",
    settings: {},
    async ask() { return {}; },
    async processInput(_input, options) {
      options?.onUsage?.({ model: "fixture", calls: 1, inputTokens: 7, outputTokens: 2, estimated: false });

      return { type: "text", text: "ok" };
    },
    async processWithFunctions() { return { type: "text", text: "ok" }; },
    async functionCall() { throw new Error("failed routing"); },
  };
  const full = options({ required: ["system2"] }, { system2: model }).system2 as System2;
  await turns.run(turn, async () => {
    await full.processInput("test");
    await full.processInput("test", { onUsage: turn.usage });
    await full.processWithFunctions("unreported", [], { stream: false });
    await assert.rejects(full.functionCall("test", { name: "f", description: "", inputSchema: {} }));
    await full.ask({}, {});
  });
  turn.complete();
  assert.equal(turn.run.modelCalls, 5);
  assert.equal(turn.run.inputTokens, 14);
  assert.equal(turn.run.outputTokens, 4);
  assert.equal(turn.run.estimatedTokens, true);
});

test("association writes require a live caller and the current identity", async () => {
  const edges: unknown[] = [];
  const memory: Memory = {
    async remember() {},
    async associate(edge) { edges.push(edge); },
    async get() { return undefined; },
    async recall() { return []; },
    async forget() { return false; },
    async clear() { return 0; },
  };
  const controller = new AbortController();
  const view = options({ required: ["memory"] }, { memory, ownerId: "owner" }, controller.signal).memory as Memory;
  const edge = { userId: "owner", sourceId: "message", targetId: "fact", type: "retrieved" };
  await view.associate!(edge);
  edge.targetId = "changed";
  assert.deepEqual(edges, [{ ...edge, targetId: "fact" }]);
  await assert.rejects(view.associate!({ ...edge, userId: "other" }), /link/);

  const guest = new TurnScope({
    id: "1", sessionId: "test", channel: "voice", text: "", createdAt: new Date(), guest: { instructions: "Guest" },
  });
  await assert.rejects(turns.run(guest, () => view.associate!(edge)), /link/);
  controller.abort();
  await assert.rejects(view.associate!(edge), { name: "AbortError" });
  assert.equal(edges.length, 1);
});

test("guest and stale callers cannot fabricate events or impersonate another user", async () => {
  const { view, events } = eventsFixture();
  const bus = view("action");
  const turn = new TurnScope({ id: "1", userId: "local", sessionId: "s", channel: "test", text: "", createdAt: new Date() });
  const guest = new TurnScope({ ...turn.origin, guest: { instructions: "Guest" } });
  const publish = () => bus.publish({ type: "project.changed", userId: "other" });

  await assert.rejects(turns.run(turn, publish), /another user/);
  await assert.rejects(turns.run(guest, publish), /guest/);
  turn.complete();
  await assert.rejects(turns.run(turn, publish), /completed/);
  assert.deepEqual(events, []);
});

test("typed calls use measured routing counts once and keep a missing report incomplete", async () => {
  const turn = new TurnScope({ id: "1", userId: "local", sessionId: "s", channel: "test", text: "ask", createdAt: new Date() });
  const samples: unknown[] = [];
  const model: System1 = {
    model: "fast",
    async ask(state, _questions, config) {
      if (state.report) config?.onUsage?.({ model: "fast", inputTokens: 21, outputTokens: 0, calls: 1, estimated: false });

      return {};
    },
  };
  const fast = options({ required: ["system1"] }, { system1: model }).system1 as System1;
  await turns.run(turn, async () => {
    await fast.ask({ report: true }, {}, { onUsage: turn.usage });
    await fast.ask({ report: true }, {}, { onUsage: (item) => samples.push(item) });
    await fast.ask({}, {});
  });
  turn.complete();
  assert.equal(samples.length, 1);
  assert.equal(turn.run.modelCalls, 3);
  assert.deepEqual(turn.run.modelUsage, [
    { model: "fast", inputTokens: 42, outputTokens: 0, calls: 3, estimated: true, incomplete: true },
  ]);
});
