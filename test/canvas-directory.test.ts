import assert from "node:assert/strict";
import test from "node:test";
import type { CanvasContributor, CanvasSuggestion } from "@plaios/core/domain";
import { CanvasRegistry, contributesToCanvas } from "../src/canvas-directory.js";

const owner = { userId: "owner" };
const coffee: CanvasSuggestion = {
  id: "coffee", title: "Pausa", prompt: "Avvia il timer", minuteOfDay: 595, weekdays: [1, 2], timezone: "Europe/Rome",
};
const target = { instanceId: "home", id: coffee.id };

test("Canvas checks the configured owner before reading or dismissing anything", async () => {
  const registry = new CanvasRegistry(() => assert.fail("not authorized"), () => owner.userId);
  const anonymous = new CanvasRegistry(() => assert.fail("owner required"), () => undefined);
  const reserved = new CanvasRegistry(() => assert.fail("reserved identity"), () => "guest");

  for (const context of [
    { userId: "" }, { userId: "another" }, { ...owner, signal: AbortSignal.abort() },
    { ...owner, metadata: { anonymous: true } }, { ...owner, guest: { instructions: "guest" } },
  ]) {
    assert.deepEqual(await registry.suggestions(context), []);
    assert.equal(await registry.dismiss(context, target), false);
  }

  assert.deepEqual(await anonymous.suggestions(owner), []);
  assert.equal(await anonymous.dismiss(owner, target), false);
  assert.deepEqual(await reserved.suggestions({ userId: "guest" }), []);
});

test("Canvas projects only public fields and preserves distinct sources sharing an id", async () => {
  const contributor: CanvasContributor = {
    async canvasSuggestions({ userId, signal }) {
      assert.equal(userId, owner.userId);
      assert.ok(signal);
      return [
        { ...coffee, instanceId: "other", dismissible: true, secret: "private" },
        { ...coffee, id: "invalid-time", minuteOfDay: 1440 },
        { ...coffee, id: "invalid-weekday", weekdays: [7] },
        { ...coffee, id: "invalid-zone", timezone: "Not/AZone" },
        { ...coffee, id: "no-action", prompt: " " },
        coffee,
      ];
    },
  };
  const registry = new CanvasRegistry(() => [
    { instanceId: "home", contributor },
    { instanceId: "bad", contributor: { async canvasSuggestions() { throw new Error("offline"); } } },
    { instanceId: "work", contributor: { ...contributor, async dismissCanvasSuggestion() { return true; } } },
  ], () => owner.userId);

  assert.ok(contributesToCanvas(contributor));
  assert.ok(!contributesToCanvas({ microfrontendData() { return { predictions: [] }; } }));
  assert.deepEqual(await registry.suggestions(owner), [
    { ...coffee, instanceId: "home", dismissible: false },
    { ...coffee, instanceId: "work", dismissible: true },
  ]);
  assert.equal(await registry.dismiss(owner, target), false);
});

test("Canvas times out a stuck plugin while retaining other sources and bounds the response", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let signal: AbortSignal | undefined;
  const registry = new CanvasRegistry(() => [
    { instanceId: "stuck", contributor: {
      async canvasSuggestions(context) {
        signal = context.signal;
        return new Promise<never>(() => {});
      },
    } },
    { instanceId: "ok", contributor: {
      async canvasSuggestions() { return Array.from({ length: 150 }, (_, index) => ({ ...coffee, id: String(index) })); },
    } },
  ], () => owner.userId);

  const request = registry.suggestions(owner);
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(1_501);
  const entries = await request;
  assert.equal(signal?.aborted, true);
  assert.equal(entries.length, 100);
  assert.ok(entries.every(({ instanceId }) => instanceId === "ok"));
});

test("Canvas only dismisses a current id on the selected instance with the owner's identity", async () => {
  const calls: string[] = [];
  const registry = new CanvasRegistry(() => ["home", "work"].map((instanceId) => ({
    instanceId,
    contributor: {
      async canvasSuggestions() { return [coffee]; },
      async dismissCanvasSuggestion({ userId }, id) {
        calls.push([instanceId, userId, id].join("/"));
        return true;
      },
    },
  })), () => owner.userId);

  assert.equal(await registry.dismiss(owner, { ...target, id: "guessed" }), false);
  assert.equal(await registry.dismiss(owner, { ...target, instanceId: "absent" }), false);
  assert.equal(await registry.dismiss(owner, { ...target, id: " coffee " }), false);
  assert.equal(await registry.dismiss(owner, target), true);
  assert.deepEqual(calls, ["home/owner/coffee"]);
});

test("Canvas abandons hung reads on cancellation and ignores results after an owner change", async () => {
  const controller = new AbortController();
  const contributor: CanvasContributor = {
    async canvasSuggestions({ signal }) {
      controller.abort();
      assert.equal(signal?.aborted, true);
      return new Promise(() => {});
    },
  };
  let userId = owner.userId;
  const registry = new CanvasRegistry(() => [{ instanceId: "home", contributor }], () => userId);

  assert.deepEqual(await registry.suggestions({ ...owner, signal: controller.signal }), []);
  contributor.canvasSuggestions = async () => {
    userId = "other";
    return [coffee];
  };
  contributor.dismissCanvasSuggestion = async () => assert.fail("owner changed");
  assert.deepEqual(await registry.suggestions(owner), []);
  userId = owner.userId;
  assert.equal(await registry.dismiss(owner, target), false);
});
