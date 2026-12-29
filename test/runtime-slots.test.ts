import assert from "node:assert/strict";
import test from "node:test";

import { buildRuntimeSlots, planKindReplacement, replaceKindComponents } from "../src/runtime-slots.js";
import type { DynamicManifestInterface } from "../src/types.js";

test("replaces every component of a kind in place", () => {
  const next = replaceKindComponents(
    [
      { package: "@plaios/codex", interface: "codex.ai", instanceId: "ai:codex" },
      { package: "@plaios/orchestrator-default", interface: "orchestrator-default.orchestrator", instanceId: "orchestrator:default" },
      { package: "@plaios/telegram", interface: "telegram.output", instanceId: "output:telegram" },
    ],
    new Map([
      ["ai:codex", "system2"],
      ["orchestrator:default", "orchestrator"],
      ["output:telegram", "output"],
    ]),
    "orchestrator",
    [{ package: "@plaios/jev-orchestrator", interface: "jev-orchestrator.orchestrator", instanceId: "orchestrator:default" }],
  );
  assert.deepEqual(next.map((item) => item.package), [
    "@plaios/codex",
    "@plaios/jev-orchestrator",
    "@plaios/telegram",
  ]);
  assert.equal(next[1]?.instanceId, "orchestrator:default");
});

test("changes namespace and drops all private fields when swapping to a different implementation", () => {
  const iface = {
    id: "jev-orchestrator.orchestrator",
    kind: "orchestrator",
    name: "Jev",
    entry: ".",
    export: ".",
    config: [{ key: "maxCapabilities", default: 50 }, { key: "apiKey" }],
  } as DynamicManifestInterface;
  const planned = planKindReplacement(
    [{
      kind: "orchestrator",
      instanceId: "orchestrator:default",
      packageName: "@plaios/orchestrator-default",
      version: "0.1.2",
      interfaceId: "orchestrator-default.orchestrator",
      webPort: 3150,
      config: { maxCapabilities: 20, fastPath: true, apiKey: "private" },
    }],
    [iface],
    "@plaios/jev-orchestrator",
    "0.1.2",
  );
  assert.deepEqual(planned, [{
    package: "@plaios/jev-orchestrator",
    version: "0.1.2",
    interface: "jev-orchestrator.orchestrator",
    instanceId: "orchestrator:jev-orchestrator.orchestrator",
    webPort: 3150,
    config: { maxCapabilities: 50 },
  }]);
});

test("builds slots from mounted components and registry keywords", () => {
  const slots = buildRuntimeSlots(
    [{
      kind: "orchestrator",
      instanceId: "orchestrator:default",
      packageName: "@plaios/orchestrator-default",
      version: "0.1.2",
      interfaceId: "orchestrator-default.orchestrator",
    }],
    [
      { name: "@plaios/orchestrator-default", version: "0.1.2", keywords: ["orchestrator"] },
      { name: "@plaios/jev-orchestrator", version: "0.1.2", description: "Jev router", keywords: ["orchestrator"] },
      { name: "@plaios/codex", version: "0.1.2", keywords: ["ai"] },
      { name: "@anthropic-ai/claude-agent-sdk", version: "0.3.0", keywords: ["ai", "agent"] },
      { name: "@plaios/systems", version: "0.1.0", keywords: ["system2"] },
    ],
  );
  const orchestrator = slots.find((slot) => slot.kind === "orchestrator");
  const ai = slots.find((slot) => slot.kind === "system2");
  assert.equal(orchestrator?.current[0]?.packageName, "@plaios/orchestrator-default");
  assert.equal(orchestrator?.current[0]?.enabled, true);
  assert.deepEqual(orchestrator?.options.map((item) => item.packageName), [
    "@plaios/jev-orchestrator",
    "@plaios/orchestrator-default",
  ]);
  assert.equal(ai?.current.length, 0);
  assert.deepEqual(ai?.options.map((item) => item.packageName), ["@plaios/codex"]);
  assert.equal(slots.some((slot) => slot.kind === "agent"), false);
});
