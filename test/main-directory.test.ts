import assert from "node:assert/strict";
import test from "node:test";
import { MainRegistry } from "../src/main-directory.js";

test("Main reads only the current owner's summaries and never shares the data bridge", async () => {
  let reads = 0;
  const contributor = {
    async mainSummary() {
      reads++;

      return { title: "Focus", secret: "hidden", items: [{ id: "1", title: "Current", action: () => {} }] };
    },
  };
  const registry = new MainRegistry(() => [{ instanceId: "focus", contributor }], () => "owner");

  assert.deepEqual(await registry.summaries({ userId: "guest" }), []);
  assert.deepEqual(await registry.forComponent("focus").summaries({ userId: "owner" }), []);
  assert.equal(reads, 0);

  const [a, b] = await Promise.all([
    registry.summaries({ userId: "owner" }),
    registry.summaries({ userId: "owner" }),
  ]);

  assert.equal(reads, 1);
  assert.notEqual(a[0]?.summary, b[0]?.summary);
  assert.deepEqual(a[0]?.summary.items, [{ id: "1", title: "Current" }]);
  assert.equal("secret" in a[0]!.summary, false);
});

test("Main preserves explicit time zones and drops invalid display hints without losing the text", async () => {
  const at = "2026-12-29T15:00:00+01:00";
  const contributor = {
    async mainSummary() {
      return {
        title: "Agenda",
        items: [
          { id: "1", title: "UTC", time: { at: "2026-12-29T14:00:00.000Z" } },
          { id: "2", title: "Rome", time: { at, label: "Scade il", other: "private" } },
          { id: "3", title: "Legacy", detail: "Friday", time: { at: "2026-12-29T15:00:00" } },
          { id: "4", title: "Wrong date", time: { at: "2026-02-31T12:15:00Z" } },
        ],
      };
    },
  };
  const registry = new MainRegistry(() => [{ instanceId: "agenda", contributor }], () => "owner");
  const [entry] = await registry.summaries({ userId: "owner" });
  const items = entry!.summary.items!;

  assert.equal(Date.parse(items[0]!.time!.at), Date.parse(at));
  assert.deepEqual(items[1]!.time, { at, label: "Scade il" });
  assert.equal(items[2]?.time, undefined);
  assert.equal(items[2]?.detail, "Friday");
  assert.equal(items[3]?.time, undefined);
});

test("Main bounds a stuck contributor and retains healthy components", async () => {
  const registry = new MainRegistry(() => [
    { instanceId: "stuck", contributor: { mainSummary: () => new Promise<never>(() => {}) } },
    { instanceId: "crash", contributor: { async mainSummary() { throw new Error("private"); } } },
    { instanceId: "ok", contributor: { async mainSummary() { return { title: "OK" }; } } },
  ], () => "owner");

  const entries = await registry.summaries({ userId: "owner" });

  assert.deepEqual(entries.map(({ summary }) => summary.status), ["attention", "attention", undefined]);
  assert.equal(entries[2]?.summary.title, "OK");
  assert.doesNotMatch(JSON.stringify(entries), /private/);
});

test("directory calls from inside any contributor cannot form a cycle", async () => {
  const sources = ["one", "two"].map((instanceId) => ({
    instanceId,
    contributor: {
      async mainSummary() {
        await Promise.resolve();
        const nested = await registry.forComponent(instanceId).summaries({ userId: "owner" });
        return { title: instanceId + nested.length };
      },
    },
  }));
  const registry = new MainRegistry(() => sources, () => "owner");
  const entries = await registry.summaries({ userId: "owner" });

  assert.deepEqual(entries.map(({ summary }) => summary.title), ["one0", "two0"]);
});

test("a stale summary never shadows a restarted instance or an owner change", async () => {
  let owner = "owner";
  const lifetime = new AbortController();
  const context = { userId: owner };
  let contributor = { mainSummary: async () => new Promise<{ title: string }>(() => {}) };
  const registry = new MainRegistry(() => [{ instanceId: "one", contributor }], () => owner);
  const old = registry.summaries({ ...context, signal: lifetime.signal });
  contributor = { mainSummary: async () => ({ title: "fresh" }) };
  const next = await registry.summaries(context);

  assert.equal(next[0]?.summary.title, "fresh");
  owner = "other";
  lifetime.abort();
  assert.deepEqual(await old, []);
  owner = "guest";
  assert.deepEqual(await registry.summaries({ userId: "guest" }), []);
});

test("Main isolates concurrent localized summaries, discarding external icon references", async () => {
  const contributor = {
    async mainSummary({ locale }: { locale?: string }) {
      return locale === "it"
        ? { title: "Schermi", icon: "monitor" }
        : { title: "Displays", icon: "https://example.invalid/icon.svg" };
    },
  };
  const registry = new MainRegistry(() => [{ instanceId: "screen", contributor }], () => "owner");
  const [en, it] = await Promise.all([
    registry.summaries({ userId: "owner" }),
    registry.summaries({ userId: "owner", locale: "it" }),
  ]);

  assert.equal(en[0]?.summary.title, "Displays");
  assert.equal(en[0]?.summary.icon, undefined);
  assert.equal(it[0]?.summary.title, "Schermi");
  assert.equal(it[0]?.summary.icon, "monitor");
});
