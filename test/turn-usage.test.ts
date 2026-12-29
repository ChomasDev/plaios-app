import assert from "node:assert/strict";
import test from "node:test";
import type { EventBus, EventInput, TurnModelUsage } from "@plaios/core/domain";
import { TurnScope } from "../src/turn-scope.js";

function scope() {
  return new TurnScope({
    id: "request",
    userId: "owner",
    sessionId: "session",
    channel: "web",
    text: "private-prompt",
    createdAt: new Date(),
  });
}

async function finish(turn: TurnScope) {
  const events: EventInput[] = [];
  const bus: EventBus = {
    async publish(event) { events.push(event); },
    subscribe() { return () => {}; },
  };
  turn.complete(bus);
  turn.complete(bus);
  await Promise.resolve();
  assert.equal(events.length, 1);
  const [event] = events;
  assert.equal(event.type, "turn.completed");
  assert.ok(event.data);
  assert.deepEqual(event.data, JSON.parse(JSON.stringify(event.data)), "all event fields must be JSON values");

  return event.data;
}

test("turns aggregate model IDs once, retain totals and never publish input or provider extras", async () => {
  const turn = scope();
  turn.run.modelTier = "economy";
  turn.run.error = "private-error";
  turn.run.capabilityIds = ["private-candidate"];
  const routing = turn.watchUsage("router-alias");
  const record = {
    model: "vendor/router", calls: 1, inputTokens: 10, outputTokens: 1, estimated: false, text: "private-result",
  };
  routing(record);
  turn.usage({ model: "standard", calls: 1, inputTokens: 30, outputTokens: 8, estimated: false });
  turn.usage({ model: "economy", calls: 1, inputTokens: 20, outputTokens: 4, estimated: true });
  routing({ ...record, calls: 0, inputTokens: 5, outputTokens: 0 });
  const data = await finish(turn);
  const expected: TurnModelUsage[] = [
    { model: "vendor/router", calls: 1, inputTokens: 15, outputTokens: 1, estimated: false, incomplete: false },
    { model: "standard", calls: 1, inputTokens: 30, outputTokens: 8, estimated: false, incomplete: false },
    { model: "economy", calls: 1, inputTokens: 20, outputTokens: 4, estimated: true, incomplete: false },
  ];

  assert.deepEqual(data.modelUsage, expected);
  assert.equal(data.model, "multiple");
  assert.equal(data.modelTier, "economy");
  assert.equal(data.modelCalls, 3);
  assert.equal(data.inputTokens, 65);
  assert.equal(data.outputTokens, 13);
  assert.equal(data.estimatedTokens, true);
  assert.doesNotMatch(JSON.stringify(data), /private-|router-alias/);
  routing(record);
  assert.deepEqual(turn.run.modelUsage, expected);
});

test("a model keeps its price only while every report has one", async () => {
  const turn = scope();
  const report = { calls: 1, inputTokens: 10, outputTokens: 1, estimated: false };
  turn.usage({ ...report, model: "priced", costUsd: 0.5 });
  turn.usage({ ...report, model: "priced", costUsd: 0.25 });
  turn.usage({ ...report, model: "partial", costUsd: 0.5 });
  turn.usage({ ...report, model: "partial" });
  turn.usage({ ...report, model: "partial", costUsd: 0.5 });
  const { modelUsage } = await finish(turn);

  assert.deepEqual((modelUsage as TurnModelUsage[]).map(({ model, costUsd }) => [model, costUsd]), [["priced", 0.75], ["partial", undefined]]);
});

test("unreported and invalid counts stay incomplete when the same model later reports both sides", async () => {
  const turn = scope();
  turn.watchUsage("one");
  turn.usage({ model: "one", calls: 1, inputTokens: -2, outputTokens: 0, estimated: false });
  turn.usage({ model: "one", calls: 1, inputTokens: 5, outputTokens: 2, estimated: false });
  const data = await finish(turn);
  assert.equal(data.model, "one");
  assert.equal(data.modelCalls, 3);
  assert.equal(data.inputTokens, 5);
  assert.equal(data.outputTokens, 2);
  assert.equal(data.estimatedTokens, true);
  assert.deepEqual(data.modelUsage, [
    { model: "one", calls: 3, inputTokens: 5, outputTokens: 2, estimated: true, incomplete: true },
  ]);
});

test("unsafe names are masked and reports without counters stay distinct from zero tokens", async () => {
  const turn = scope();
  turn.watchUsage("sk-hidden");
  turn.usage({ model: "private prompt", calls: 1, estimated: true });
  const data = await finish(turn);
  assert.doesNotMatch(JSON.stringify(data), /sk-hidden|private/);
  assert.deepEqual(data.modelUsage, [{ model: "unknown", calls: 2, estimated: true, incomplete: true }]);
  assert.equal("inputTokens" in data, false);
  assert.equal("outputTokens" in data, false);

  const local = await finish(scope());
  assert.equal(local.model, "none");
  assert.equal(local.modelCalls, 0);
  assert.equal("modelUsage" in local, false);
});

test("large model sets fit a 16 KiB event while preserving totals and overflow as unassigned", async () => {
  const turn = scope();
  for (let i = 0; i < 250; i++) {
    turn.usage({ model: String(i).padEnd(160, "x"), calls: 1, inputTokens: 1, outputTokens: 2, estimated: false });
  }

  const data = await finish(turn);
  assert.ok(Buffer.byteLength(JSON.stringify(data)) < 16 * 1024);
  assert.equal(data.modelCalls, 250);
  assert.equal(data.inputTokens, 250);
  assert.equal(data.outputTokens, 500);
  const rows = turn.run.modelUsage!;
  assert.equal(rows.reduce((sum, row) => sum + row.calls, 0), 250);
  assert.ok(rows.some(({ model }) => model === "unknown"));
});
