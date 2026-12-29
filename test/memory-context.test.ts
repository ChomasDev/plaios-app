import assert from "node:assert/strict";
import test from "node:test";
import type { InputMessage, Memory, MemoryEntry, MemoryQuery } from "@plaios/core/domain";
import { renderContextMemory, selectContextMemories } from "../src/agent-memory-context.js";

const long = "parola ".repeat(400);
const message: InputMessage = {
  id: "m",
  userId: "thomas",
  sessionId: "s",
  channel: "telegram",
  text: "Ciao",
  createdAt: new Date(),
};

function entry(id: string, content: string, metadata: Record<string, unknown> = {}): MemoryEntry {
  return { id, userId: message.userId, kind: "episodic", content, createdAt: new Date("2026-08-10"), metadata };
}

function memory(recall: Memory["recall"]): Memory {
  return {
    recall,
    async remember() {},
    async get() { throw new Error("Unexpected get"); },
    async forget() { return false; },
    async clear() { return 0; },
  };
}

test("context memories are short, varied and capped per story", async () => {
  const story = Array.from({ length: 30 }, (_, index) =>
    entry(`life-${index}`, `${long} scena ${index}`, { narrativeArc: "Alessia", sourceRefs: [{ document: "serie.docx" }] }));
  const reinforced: string[] = [];
  const graph = {
    ...memory(async (query = {}) => {
      if (query.kinds?.includes("working")) return [];

      return query.text ? [...story, entry("fact", "Valentina Brisolin e amica di Alex", { namespace: "user-memory" })] : [];
    }),
    async reinforce(ids: readonly string[]) {
      reinforced.push(...ids);
    },
  };
  const picked = await selectContextMemories(graph, message, "Valentina");
  assert.ok(picked.filter(({ metadata }) => metadata?.narrativeArc === "Alessia").length <= 3);
  assert.ok(picked.some(({ id }) => id === "fact"));
  assert.deepEqual(reinforced, picked.map(({ id }) => id));
  const rendered = renderContextMemory(picked[0]!);
  assert.ok(rendered.length < 650);
  assert.match(rendered, /excerpt of \d+ chars; memory_retrieval id/);
});

test("a nickname finds only the caller's person node and graph neighbours", async () => {
  const person = {
    id: "entity-v",
    type: "people",
    label: "Valentina",
    userId: message.userId,
    data: { aliases: ["Vale"] },
    createdAt: new Date(),
  };
  const graph = {
    ...memory(async () => []),
    async listNodes(query?: Pick<MemoryQuery, "userId">) {
      assert.equal(query?.userId, message.userId);

      return [
        person,
        { ...person, id: "other", userId: "bob" },
        { ...person, id: "unscoped", userId: undefined },
      ];
    },
    async neighbors(id: string) {
      assert.equal(id, person.id);

      return [
        { ...person, id: "entity-a", label: "Alex" },
        { ...person, id: "chat-1", type: "memory", label: "..." },
        { ...person, id: "foreign", label: "other user", userId: "bob" },
        { ...person, id: "private", label: "unscoped", userId: undefined },
      ];
    },
  };
  const picked = await selectContextMemories(graph, message, "cosa sai sulla vale?");
  assert.deepEqual(picked.map((item) => item.id), ["entity-v"]);
  assert.deepEqual((picked[0].content as { related?: unknown }).related, ["Alex (people)"]);
});

test("only scoped results can enter any context slot or receive reinforcement", async () => {
  const queries: MemoryQuery[] = [];
  const reinforced: string[] = [];
  const privateEntry = entry("x", "Private material " + long, { namespace: "user-memory" });
  const graph = {
    ...memory(async (query = {}) => {
      queries.push(query);

      return [
        { ...privateEntry, userId: undefined },
        { ...privateEntry, userId: "bob" },
        { ...privateEntry, metadata: { ...privateEntry.metadata, guest: true } },
        { ...privateEntry, kind: "working", sessionId: "other", metadata: { namespace: "chat-history", role: "assistant" } },
      ];
    }),
    async reinforce(ids: string[]) { reinforced.push(...ids); },
  };

  assert.deepEqual(await selectContextMemories(graph, message, "Private"), []);
  assert.ok(queries.every((query) => query.userId === message.userId));
  assert.deepEqual(reinforced, []);
});

test("anonymous users and guests never query the graph", async () => {
  const graph = {
    ...memory(async () => assert.fail("unexpected recall")),
    async listNodes() { assert.fail("unexpected graph access"); },
  };

  for (const update of [
    { userId: undefined },
    { userId: "anonymous" },
    { userId: "unknown" },
    { userId: " " },
    { guest: { instructions: "Help" } },
    { metadata: { guest: true } },
    { metadata: { anonymous: true } },
  ]) {
    assert.deepEqual(await selectContextMemories(graph, { ...message, ...update }, "Private"), []);
  }
});
