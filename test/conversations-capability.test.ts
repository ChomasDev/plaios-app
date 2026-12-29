import assert from "node:assert/strict";
import test from "node:test";
import type {
  CapabilityExecutionContext,
  Memory,
  MemoryEntry,
  MemoryQuery,
} from "@plaios/core/domain";

import { ConversationsCapability } from "../src/conversations-capability.js";

function entry(id: string, sessionId: string, role: string, content: string, minute: number, channel = "web"): MemoryEntry {
  return {
    id,
    userId: "alice",
    kind: "working",
    content,
    sessionId,
    createdAt: new Date(Date.UTC(2026, 9, 30, 10, minute)),
    metadata: { namespace: "chat-history", role, channel },
  };
}

function fixture(entries: MemoryEntry[]) {
  const queries: MemoryQuery[] = [];
  const memory: Memory = {
    async remember() {},
    async recall(query = {}) {
      queries.push(query);

      // Deliberately ignore filters to verify the caller also enforces them.
      return entries;
    },
    async get() { throw new Error("Unscoped get"); },
    async forget() { return false; },
    async clear() { return 0; },
  };

  return { queries, capability: new ConversationsCapability(() => memory) };
}

const context: CapabilityExecutionContext = {
  runId: "run",
  callId: "call",
  userId: "alice",
  sessionId: "current",
  startedAt: new Date(),
};
const list = { action: "list", sessionId: null, query: null } as const;

test("lists conversations of every channel and reads one oldest first", async () => {
  const { capability, queries } = fixture([
    entry("4", "tg-1", "assistant", "Done", 4, "telegram"),
    entry("3", "tg-1", "user", "Spegni la luce", 3, "telegram"),
    entry("2", "web-1", "assistant", "Rome is nice", 2),
    entry("1", "web-1", "user", "Plan a trip to Rome", 1),
  ]);
  const result = await capability.execute(list, context);
  assert.ok(result.success);
  assert.match(result.data.text, /tg-1 · telegram · 2026-10-30 10:04 · 2 message\(s\) · "Spegni la luce"/);
  assert.match(result.data.text, /web-1 · web .* "Plan a trip to Rome"/);

  const read = await capability.execute({ action: "read", sessionId: "web-1", query: null }, context);
  assert.ok(read.success);
  assert.match(read.data.text, /USER: Plan a trip to Rome\n.*ASSISTANT: Rome is nice/);
  assert.doesNotMatch(read.data.text, /Spegni/);
  assert.equal(queries.at(-1)?.metadata?.namespace, "chat-history");
  assert.equal(queries.at(-1)?.sessionId, "web-1");

  assert.equal((await capability.execute({ ...list, action: "read" }, context)).success, false);
  assert.equal((await new ConversationsCapability(() => undefined).execute(list, context)).success, false);
});

test("list, search and read never disclose another user's conversations, even with a guessed session", async () => {
  const other = entry("id", "guess", "user", "private", 2);
  const { capability, queries } = fixture([
    entry("own", "same", "user", "public", 1),
    { ...other, userId: "bob" },
    { ...other, sessionId: "same", userId: "bob" },
    { ...other, userId: undefined },
    { ...other, kind: "semantic" },
    { ...other, metadata: { namespace: "protocol" } },
    { ...other, metadata: { ...other.metadata, guest: true } },
  ]);

  for (const input of [
    list,
    { action: "search", sessionId: null, query: "topic" },
    { action: "read", sessionId: "same", query: null },
  ] as const) {
    const result = await capability.execute(input, context);
    assert.ok(result.success);
    assert.match(result.data.text, /public/);
    assert.doesNotMatch(result.data.text, /private|guess/);
  }

  const guessed = await capability.execute({ ...list, action: "read", sessionId: "guess" }, context);
  assert.ok(!guessed.success);
  assert.equal(guessed.error.code, "NOT_FOUND");
  assert.ok(queries.every((query) => query.userId === context.userId));
});

test("guest and anonymous conversations cannot invoke the history reader", async () => {
  const { capability, queries } = fixture([]);

  for (const caller of [
    ...[undefined, " ", "guest", "anon", "Anonymous", "unknown", " alice ", "plaios-session:guess"]
      .map((userId) => ({ ...context, userId })),
    { ...context, metadata: { guest: true } },
    { ...context, metadata: { anonymous: true } },
  ]) {
    assert.equal((await capability.execute(list, caller)).success, false);
  }

  assert.equal(queries.length, 0);
});
