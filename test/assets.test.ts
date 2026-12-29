import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import type {
  ArtifactPublisher,
  AssetJobs,
  AssetLibrary,
  AssetLibraryProvider,
  AssetRecord,
  Memory,
} from "@plaios/core/domain";

import { openLibrary, privateDataDirectory, storageKey, validateAssetNamespace } from "../src/asset-access.js";
import { assetJobs, ownerAccess } from "../src/asset-jobs.js";
import { componentOptions } from "../src/component-options.js";
import { parseDynamicAppConfig, serializeDynamicAppConfig } from "../src/config.js";
import { DynamicRuntime } from "../src/runtime.js";
import { planKindReplacement } from "../src/runtime-slots.js";
import { TurnScope, turns } from "../src/turn-scope.js";
import type { DynamicComponentConfig, DynamicManifestInterface } from "../src/types.js";

const component = {
  package: "fixture",
  interface: "fixture.action",
  instanceId: "action:one",
  assetNamespace: "drawings",
};
const role: DynamicManifestInterface = {
  id: component.interface,
  kind: "action",
  name: "Fixture",
  entry: ".",
  export: ".",
  required: ["assets", "artifacts", "assetJobs"],
};

function turn(userId = "owner") {
  return new TurnScope({ id: "1", userId, sessionId: "s", channel: "test", text: "save", createdAt: new Date() });
}

function provider() {
  const calls: { ownerId: string; namespace: string }[] = [];
  const records: AssetRecord[] = [];
  const unused = async (): Promise<never> => { throw new Error("Unused"); };
  const collection = {
    hidden: true,
    list: async () => records,
    async save(input: Omit<AssetRecord, "id">) {
      const entry = { ...input, id: "1" };
      records.push(entry);

      return entry;
    },
    remove: unused,
    link: unused,
    linkNamed: unused,
    images: unused,
    attach: unused,
    readImage: unused,
    removeImage: unused,
  };
  const memory: AssetLibraryProvider = {
    openAssets(scope) {
      calls.push(scope);

      return collection;
    },
  };

  return { calls, records, collection, memory: memory as Memory & AssetLibraryProvider };
}

function options(
  memory: Memory,
  definition: DynamicComponentConfig = component,
  manifest = role,
  ownerId = "owner",
  signal = new AbortController().signal,
  projectRoot = "/project",
) {
  return componentOptions(manifest, definition, {
    memory,
    projectRoot,
    ownerId,
    providers: [],
    main: { async summaries() { return []; } },
  }, signal);
}

test("collection grants are operator-owned and reserved across disabled components and replacements", async () => {
  const config = parseDynamicAppConfig(JSON.stringify({
    schemaVersion: 1,
    registry: "https://example.invalid",
    components: [component],
  }));

  assert.equal(parseDynamicAppConfig(serializeDynamicAppConfig(config)).components[0]?.assetNamespace, "drawings");

  for (const key of ["", "a".repeat(64), ".", "../host", "host", "user-memory", "chat-history", "protocol",
    "night-reflection", "plaios-chat", "foo:bar", "a b", "A", " a", null, 2]) {
    assert.throws(() => validateAssetNamespace(key), /assetNamespace/);
  }

  config.components.push({ ...component, instanceId: "action:two", enabled: false });
  const runtime = new DynamicRuntime("/unused", "/unused", "/unused", config);
  await assert.rejects(runtime.load(), /Duplicate asset namespace/);

  const old = [{ ...component, packageName: component.package, interfaceId: role.id, version: "1", kind: role.kind }];

  assert.equal(planKindReplacement(old, [role], "fixture", "2")[0]?.assetNamespace, "drawings");
  assert.equal(planKindReplacement(old, [role], "other", "2")[0]?.assetNamespace, undefined);
  assert.equal(planKindReplacement(old, [{ ...role, id: "other" }], "fixture", "2")[0]?.assetNamespace, undefined);
});

test("injection requires a capable provider, explicit grant, declared services and a known owner", () => {
  const { calls, memory } = provider();
  const noGrant = { ...component, assetNamespace: undefined };

  assert.throws(() => options(memory, noGrant), /Missing required service assets/);
  assert.throws(() => options({} as Memory), /Missing required service assets/);
  assert.throws(() => options(memory, component, role, ""), /Missing required service assets/);
  assert.throws(() => options(memory, component, role, "guest"), /Owner access/);
  assert.throws(() => options(memory, component, { ...role, required: ["assetJobs"] }), /requires assets or artifacts/);
  for (const field of ["assets", "assetNamespace", "assetJobs", "artifacts", "dataDirectory"]) {
    assert.throws(() => options(memory, { ...component, config: { [field]: "fake" } }), /Reserved host option/);
    assert.throws(() => options(memory, component, { ...role, config: [{ key: field, default: "fake" }] }), /Reserved host option/);
  }

  const empty = options(memory, noGrant, { ...role, required: [], optional: ["assets"] });
  for (const field of ["assets", "assetJobs", "artifacts", "dataDirectory"]) assert.equal(field in empty, false);

  assert.deepEqual(calls, []);

  const injected = options(memory);
  assert.deepEqual(calls, [{ namespace: "drawings", ownerId: "owner" }]);
  assert.equal(injected.dataDirectory, privateDataDirectory("/project", storageKey(component, "owner")));

  for (const port of ["assets", "artifacts", "assetJobs"]) assert.ok(Object.isFrozen(injected[port]));
  assert.equal("memory" in injected, false);
  assert.equal("hidden" in (injected.assets as AssetLibrary), false);
});

test("a data directory follows the same package, role, instance, grant and owner across upgrades", () => {
  const current = storageKey(component, "owner");
  const upgrade = { ...component, version: "2.0.0" };
  assert.match(current, /^[a-f0-9]{64}$/);
  assert.equal(storageKey(upgrade, "owner"), current);
  assert.notEqual(storageKey(component, "other"), current);

  for (const key of ["package", "interface", "instanceId", "assetNamespace"]) {
    assert.notEqual(storageKey({ ...component, [key]: "other" }, "owner"), current);
  }
});

test("injected records never retain caller or provider references and cancellation revokes pending reads", async () => {
  const { memory, records, collection } = provider();
  const lifecycle = new AbortController();
  const library = openLibrary(memory, "drawings", "owner", lifecycle.signal)!;
  const data = { nested: { number: 1 } };
  const saved = await library.save({ type: "poster", label: "Paper", data });
  data.nested.number = 2;
  saved.label = "changed";
  const [record] = await library.list("poster");
  assert.deepEqual(record, { type: "poster", label: "Paper", data: { nested: { number: 1 } }, id: "1" });
  record.label = "replaced";
  assert.equal(records[0]?.label, "Paper");

  const pending = library.list("poster");
  lifecycle.abort();
  await assert.rejects(pending, /aborted/);
  await assert.rejects(library.list("poster"), /aborted/);

  Reflect.deleteProperty(collection, "readImage");
  assert.throws(() => openLibrary(memory, "drawings", "owner", new AbortController().signal), /Missing asset operation/);
});

test("a grant cannot be borrowed by guests, a second user or a finished turn", async () => {
  const { memory } = provider();
  const ports = options(memory);
  const assets = ports.assets as AssetLibrary;
  const publications = ports.artifacts as ArtifactPublisher;
  const jobs = ports.assetJobs as AssetJobs;
  const owner = turn();
  const guest = new TurnScope({ ...owner.origin, guest: { instructions: "Guest" } });
  const anonymous = new TurnScope({ ...owner.origin, metadata: { anonymous: true } });
  const noId = new TurnScope({ ...owner.origin, userId: undefined });
  const finished = turn();
  finished.complete();

  for (const blocked of [turn("other"), guest, anonymous, noId, finished]) {
    await turns.run(blocked, async () => {
      await assert.rejects(assets.list("photo"), /Owner access/);
      await assert.rejects(publications.remove("bad"), /Owner access/);
      assert.throws(() => publications.url("bad"), /Owner access/);
      await assert.rejects(jobs.run(async () => {}), /Owner access/);
    });
  }
});

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((complete) => { resolve = complete; });

  return { promise, resolve };
}

async function temporaryRoot(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "plaios-grants-"));
  t.after(() => rm(root, { force: true, recursive: true }));

  return root;
}

test("media work can finish its own publication without reopening a turn or extending another component", async (t) => {
  const { memory } = provider();
  const lifetime = new AbortController();
  const ports = options(memory, component, role, "owner", lifetime.signal, await temporaryRoot(t));
  const jobs = ports.assetJobs as AssetJobs;
  const library = ports.assets as AssetLibrary;
  const publications = ports.artifacts as ArtifactPublisher;
  const scope = turn();
  const otherCheck = ownerAccess("owner", new AbortController().signal);
  let cleanup: Promise<void> | undefined;
  const resume = deferred();
  const finish = deferred();

  const job = turns.run(scope, () => jobs.run(async (signal) => {
    await resume.promise;
    assert.equal(turns.getStore(), scope);
    assert.ok(scope.finished);
    assert.throws(otherCheck, /Owner access/);
    await assert.rejects(jobs.run(async () => {}), /active owner/);
    await turns.run(turn("visitor"), () => assert.rejects(library.list("page"), /Owner access/));
    await library.save({ type: "poster", label: "Blue", data: {} });
    const output = await publications.publish({ name: "poster.txt", mediaType: "text/plain", bytes: new Uint8Array([1]) });

    assert.equal(publications.url(output.id), output.url);
    cleanup = finish.promise.then(async () => {
      assert.ok(signal.aborted);
      await assert.rejects(library.list("page"), /aborted/);
      assert.throws(() => publications.url(output.id), /aborted/);
    });
  }));

  scope.complete();
  resume.resolve();
  await job;
  finish.resolve();
  assert.ok(cleanup);
  await cleanup;
});

test("background work has a bounded concurrency and is cancelled with the instance", async () => {
  const lifetime = new AbortController();
  const jobs = assetJobs("owner", lifetime.signal);
  const errors = Array.from({ length: 32 }, () => jobs.run((signal) =>
    new Promise((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }))
  ));

  await assert.rejects(jobs.run(async () => {}), /Too many/);
  const settled = Promise.all(errors.map((pending) => assert.rejects(pending, /aborted/)));
  lifetime.abort();
  await settled;
  await assert.rejects(jobs.run(async () => {}), /aborted/);
});
