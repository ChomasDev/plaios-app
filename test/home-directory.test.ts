import assert from "node:assert/strict";
import test from "node:test";
import type { Database, HomeContributor, HomeItem, HomeOverview } from "@plaios/core/domain";

import { HomeRegistry, contributesToHome } from "../src/home-directory.js";
import { SeenNews } from "../src/seen-news.js";

const context = { userId: "thomas" };

function memoryDatabase(): Database {
  const rows = new Map<string, Record<string, unknown>>();

  return {
    async init() {},
    async get(_table: string, query?: unknown) { return typeof query === "string" ? rows.get(query) : [...rows.values()]; },
    async set(_table: string, id: string, row: Record<string, unknown>) { rows.set(id, row); },
    async delete(_table: string, id: string) { return Number(rows.delete(id)); },
  } as unknown as Database;
}

function registry(contributor: Partial<HomeContributor> & Pick<HomeContributor, "homeItems">, database?: Database) {
  return new HomeRegistry(
    () => [{ instanceId: "lists:1", contributor }],
    () => "thomas",
    new SeenNews(() => database),
  );
}

test("shows valid items to the owner only", async () => {
  const items: unknown[] = [
    { id: "1", kind: "todo", title: "Latte" },
    { id: "1", kind: "todo", title: "Duplicato" },
    { id: "2", kind: "todo", title: "" },
    { id: "3", kind: "scheduled", title: "Briefing", at: "2026-12-29T08:00:00+01:00", url: "javascript:alert(1)" },
  ];
  const home = registry({ homeItems: async () => items as HomeItem[], settleHomeItem: async () => true });

  assert.deepEqual(await home.items(context), [
    { id: "1", kind: "todo", title: "Latte", instanceId: "lists:1", settleable: true },
    { id: "3", kind: "scheduled", title: "Briefing", at: "2026-12-29T08:00:00+01:00", url: undefined, instanceId: "lists:1", settleable: false },
  ]);
  assert.deepEqual(await home.items({ userId: "altro" }), []);
  assert.equal(contributesToHome({}), false);
});

test("an overview is bounded, checked and shown to the owner only", async () => {
  const good = { title: "Costi", value: "3 $", trend: [{ label: "2026-12-29", value: 3, text: "29 dicembre, 3 $" }] };
  let answer: unknown = good;
  const home = registry({ homeItems: async () => [], homeOverview: async () => answer as HomeOverview });

  assert.deepEqual(await home.overview(context), [{ ...good, instanceId: "lists:1" }]);
  assert.deepEqual(await home.overview({ userId: "altro" }), []);

  for (answer of [undefined, { title: "" }, { ...good, trend: [{ label: "x", value: NaN, text: "" }] }]) {
    assert.deepEqual(await home.overview(context), []);
  }
  assert.deepEqual(await registry({ homeItems: async () => [] }).overview(context), []);
});

test("the page of an item is an encoded query, never another address", async () => {
  const home = registry({ homeItems: async () => [
    { id: "1", kind: "scheduled", title: "Briefing", page: "edit=cronjob-1" },
    { id: "2", kind: "scheduled", title: "Briefing", page: "edit=1#main/other" },
  ] });

  assert.deepEqual((await home.items(context)).map(({ page }) => page), ["edit=cronjob-1", undefined]);
});

test("a component that fails or hangs does not block the home", async () => {
  const home = registry({ homeItems: async () => { throw new Error("offline"); } });
  assert.deepEqual(await home.items(context), []);
});

test("answers only what is offered, with one of its choices", async () => {
  const answers: unknown[] = [];
  const home = registry({
    homeItems: async () => [
      { id: "tick", kind: "todo", title: "Latte" },
      { id: "ask", kind: "todo", title: "Approvare", choices: [{ id: "granted", label: "Approva" }] },
    ],
    settleHomeItem: async (_context, id, choice) => { answers.push([id, choice]); return true; },
  });
  const settle = (id: string, choice?: string) => home.settle(context, { instanceId: "lists:1", id, ...(choice ? { choice } : {}) });

  assert.equal(await settle("missing"), false);
  assert.equal(await settle("tick", "granted"), false);
  assert.equal(await settle("ask"), false);
  assert.equal(await settle("ask", "other"), false);
  assert.equal(await settle("tick"), true);
  assert.equal(await settle("ask", "granted"), true);
  assert.deepEqual(answers, [["tick", undefined], ["ask", "granted"]]);
  assert.equal(await home.settle({ userId: "altro" }, { instanceId: "lists:1", id: "tick" }), false);
});

test("remembers the news the owner dismissed", async () => {
  const news: HomeItem = { id: "run-1", kind: "news", title: "CI non riuscita" };
  const home = registry({ homeItems: async () => [news] }, memoryDatabase());
  const target = { instanceId: "lists:1", id: "run-1" };

  assert.equal((await home.items(context))[0]?.settleable, true);
  assert.equal(await home.settle(context, target), true);
  assert.deepEqual(await home.items(context), []);

  // Without a database there is nowhere to remember it.
  const forgetful = registry({ homeItems: async () => [news] });
  assert.equal((await forgetful.items(context))[0]?.settleable, false);
  assert.equal(await forgetful.settle(context, target), false);
});
