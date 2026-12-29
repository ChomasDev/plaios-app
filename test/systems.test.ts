import assert from "node:assert/strict";
import test from "node:test";

import { parsePackageManifest } from "../src/manifest.js";
import { DynamicRuntime } from "../src/runtime.js";

const manifest = (kind: string, uses: string) => parsePackageManifest(`
schemaVersion: 1
id: demo
name: Demo
version: 0.1.0
interfaces:
  - id: demo.x
    kind: ${kind}
${uses}
`).interfaces[0]!;

test("manifests published with kind `ai` load as system2", () => {
  const legacy = manifest("ai", "    required: [ai]");
  assert.equal(legacy.kind, "system2");
  assert.deepEqual(legacy.required, ["system2"]);
});

test("plugins receive System 1 and System 2 they declare, picked by instanceId", () => {
  const runtime = new DynamicRuntime(".", ".", "plaios.yaml", { schemaVersion: 1, registry: "", server: { host: "", port: 0 }, components: [] } as never);
  const makeModel = (model: string) => ({
    model,
    provider: model,
    settings: {},
    privateCredential: "never-shared",
    ask: async () => ({}),
    processInput: async () => ({ type: "text", text: model }),
    processWithFunctions: async () => ({ type: "text", text: model }),
    functionCall: async () => ({}),
  });
  const jev = makeModel("jev");
  const codex = makeModel("codex");
  const openrouter = makeModel("openrouter");
  const internals = runtime as unknown as {
    components: unknown[];
    optionsFor(manifestInterface: unknown, definition: unknown, signal: AbortSignal): {
      system1?: { model: string };
      system2?: { model: string };
    };
  };
  const optionsFor = (entry: unknown, config = {}) =>
    internals.optionsFor(entry, { instanceId: "action:demo", config }, new AbortController().signal);

  internals.components = [
    { definition: { instanceId: "system1:jev" }, descriptor: { kind: "system1" }, instance: jev },
    { definition: { instanceId: "ai:codex" }, descriptor: { kind: "system2", instanceId: "ai:codex" }, instance: codex },
    { definition: { instanceId: "ai:openrouter" }, descriptor: { kind: "system2", instanceId: "ai:openrouter" }, instance: openrouter },
  ];
  const plugin = manifest("action", "    required: [system2]\n    optional: [system1]");
  const plain = manifest("action", "    required: []");

  const options = optionsFor(plugin);
  assert.equal(options.system1?.model, "jev");
  assert.equal(options.system2?.model, "codex");
  assert.notEqual(options.system1, jev);
  assert.notEqual(options.system2, codex);
  assert.ok(!("privateCredential" in options.system2!));

  const picked = optionsFor(plugin, { system2Instance: "ai:openrouter" });
  assert.equal(picked.system2?.model, "openrouter");
  assert.equal(optionsFor(plain).system2, undefined);

  (runtime as unknown as { config: { active: Record<string, string> } }).config.active = { system2: "ai:openrouter" };
  assert.equal(optionsFor(plugin).system2?.model, "openrouter");
  assert.equal(optionsFor(plugin, { system2Instance: "ai:codex" }).system2?.model, "codex");
  assert.throws(() => optionsFor(plugin, { system2Instance: "unknown" }), /Unknown component/);
});
