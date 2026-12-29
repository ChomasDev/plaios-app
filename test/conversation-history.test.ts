import assert from "node:assert/strict";
import test from "node:test";
import type { InputMessage, Memory, MemoryEntry, MemoryQuery } from "@plaios/core/domain";

import { ConversationHistory } from "../src/agent-conversation-history.js";
import { findMatchingProtocol, parseProtocolRemember, saveProtocol, type ProtocolMemory } from "../src/agent-protocols.js";

function memoryWith(entries: MemoryEntry[]): Memory {
  return {
    async remember() {},
    async recall() {
      return entries;
    },
    async get() {
      return undefined;
    },
    async forget() {
      return false;
    },
    async clear() {
      return 0;
    },
  };
}

function message(overrides: Partial<InputMessage> = {}): InputMessage {
  return {
    id: "input-1",
    channel: "openrouter-api",
    sessionId: "openrouter-thomas",
    userId: "thomas",
    text: "Le metti blu",
    createdAt: new Date("2026-09-18T22:00:03.000Z"),
    ...overrides,
  };
}

test("keeps the current utterance and attaches incoming last 10 turns", async () => {
  const history = new ConversationHistory(memoryWith([]));
  const turns = Array.from({ length: 12 }, (_, index) => ({
    role: index % 2 === 0 ? "user" : "assistant",
    content: `turn ${index + 1}`,
  }));
  const contextualized = await history.contextualize(message({
    metadata: {
      originalText: "Le metti blu",
      conversationHistory: turns,
    },
  }));

  assert.equal(contextualized.metadata?.originalText, "Le metti blu");
  assert.deepEqual(contextualized.metadata?.conversationHistory, turns.slice(-10));
  assert.match(contextualized.text, /USER: turn 3/);
  assert.doesNotMatch(contextualized.text, /USER: turn 1\n/);
});

test("peels an OpenClaw transcript into the last user turn and prior messages", async () => {
  const history = new ConversationHistory(memoryWith([]));
  const transcript = [
    "Conversation supplied through an OpenRouter-compatible API:",
    "",
    "USER:",
    "Accendi tutte le luci in ufficio.",
    "",
    "ASSISTANT:",
    "Fatto, ho acceso led ufficio e Luce ufficio.",
    "",
    "USER:",
    "Le metti blu.",
  ].join("\n");
  const contextualized = await history.contextualize(message({
    text: transcript,
    metadata: { originalText: transcript },
  }));

  assert.equal(contextualized.metadata?.originalText, "Le metti blu.");
  assert.deepEqual(contextualized.metadata?.conversationHistory, [
    { role: "user", content: "Accendi tutte le luci in ufficio." },
    { role: "assistant", content: "Fatto, ho acceso led ufficio e Luce ufficio." },
  ]);
});

test("stores a protocol remember phrase and confirms it", async () => {
  const stored: unknown[] = [];
  const graph: Memory & ProtocolMemory = {
    ...memoryWith([]),
    async remember(entry) { stored.push(entry); },
  };
  const history = new ConversationHistory(graph);

  const contextualized = await history.contextualize(message({
    text: 'ricorda che quando dico "protocollo agentos" devi aprire sul mac agentos che è al ip http://192.0.2.40:3100',
  }));

  assert.equal(contextualized.metadata?.protocolRemembered, true);
  assert.equal(contextualized.metadata?.protocolTrigger, "protocollo agentos");
  assert.match(String(contextualized.metadata?.protocolConfirmation), /192\.0\.2\.40:3100/);
  assert.equal(stored.length, 1);
  assert.ok(stored.some((item) => isRecord(item) && isRecord(item.metadata) && item.metadata.namespace === "protocol"
    && Array.isArray(item.metadata.entities) && item.metadata.entities[0].type === "protocol"));
});

test("expands a matching protocol before the orchestrator runs", async () => {
  const graph: Memory & ProtocolMemory = {
    ...memoryWith([]),
    async listNodes() {
      return [{
        id: "agentos",
        type: "protocol",
        label: "protocollo agentos",
        userId: "thomas",
        data: {
          trigger: "protocollo agentos",
          expansion: "Apri http://192.0.2.40:3100 sul Mac",
          url: "http://192.0.2.40:3100",
        },
      }];
    },
  };
  const history = new ConversationHistory(graph);

  const contextualized = await history.contextualize(message({
    text: "protocollo agentos",
  }));

  assert.equal(contextualized.metadata?.originalText, "Apri http://192.0.2.40:3100 sul Mac");
  assert.equal(contextualized.metadata?.protocolTrigger, "protocollo agentos");
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object";
}

test("a reply in another session sees the recent proactive question", async () => {
  const asked: MemoryEntry = {
    id: "chat-assistant-cron",
    kind: "working",
    content: "Vuoi che spenga la luce?",
    createdAt: new Date("2026-09-18T21:55:00.000Z"),
    userId: "thomas",
    sessionId: "pattern-lights",
    metadata: { namespace: "chat-history", role: "assistant", proactive: true },
  };
  const stale: MemoryEntry = { ...asked, id: "old", content: "Old question", createdAt: new Date("2026-09-17T21:55:00.000Z") };
  const memory = memoryWith([]);
  memory.recall = async (query) => query?.metadata?.proactive === true ? [asked, stale] : [];
  const contextualized = await new ConversationHistory(memory).contextualize(message({ text: "sì" }));

  assert.match(contextualized.text, /ASSISTANT: Vuoi che spenga la luce\?/);
  assert.doesNotMatch(contextualized.text, /Old question/);
});

test("owner history checks both user and session, even when the provider ignores filters", async () => {
  const request = message();
  const base: MemoryEntry = {
    id: "own",
    kind: "working",
    createdAt: request.createdAt,
    content: "Own previous message",
    userId: request.userId,
    sessionId: request.sessionId,
    metadata: { namespace: "chat-history", role: "user", channel: request.channel },
  };
  const memory = memoryWith([
    base,
    { ...base, id: "foreign", userId: "other", content: "private" },
    { ...base, id: "unowned", userId: undefined, content: "private" },
    { ...base, id: "elsewhere", sessionId: "different", metadata: { ...base.metadata, role: "assistant" }, content: "private" },
    { ...base, id: "bot", userId: "other", sessionId: "cron", content: "private", metadata: { ...base.metadata, proactive: true, role: "assistant" } },
  ]);
  const result = await new ConversationHistory(memory).contextualize(request);
  assert.match(result.text, /Own previous message/);
  assert.doesNotMatch(result.text, /private/);
});

test("writing in a voice chat goes on from what was said", async () => {
  const request = message({ channel: "web", sessionId: "voice-live-1", text: "E quindi?" });
  const spoken: MemoryEntry = {
    id: "spoken",
    kind: "working",
    createdAt: request.createdAt,
    content: "Parliamo dello schermo virtuale",
    userId: request.userId,
    sessionId: "voice-live-1",
    metadata: { namespace: "chat-history", role: "user", channel: "voice-live" },
  };
  const memory = memoryWith([spoken]);
  memory.recall = async (query = {}) =>
    [spoken].filter((entry) => entry.sessionId === query.sessionId &&
      Object.entries(query.metadata ?? {}).every(([key, value]) => entry.metadata?.[key] === value));
  const result = await new ConversationHistory(memory).contextualize(request);

  assert.match(result.text, /USER: Parliamo dello schermo virtuale/);
});

test("anonymous and guest history survives only within its channel, session and identity", async () => {
  const entries: MemoryEntry[] = [];
  const queries: MemoryQuery[] = [];
  const memory = memoryWith(entries);
  memory.remember = async (entry) => { entries.push(entry); };
  memory.recall = async (query = {}) => {
    queries.push(query);

    return entries;
  };
  const history = new ConversationHistory(memory);
  const createdAt = new Date(0);
  const owner = message({ createdAt, text: "Owner secret" });
  const visitor = message({ createdAt, guest: { instructions: "Help" }, text: "Guest private" });
  const anonymous = message({ createdAt, userId: undefined, text: "Anonymous private" });

  for (const turn of [owner, visitor, anonymous]) {
    await history.rememberUser(turn);
    await history.rememberAssistant(turn, turn.text + " reply");
  }
  assert.equal(new Set(entries.map(({ id }) => id)).size, 6);
  assert.equal(new Set(entries.map(({ userId }) => userId)).size, 3);

  for (const turn of [visitor, anonymous]) {
    const followup = await history.contextualize({ ...turn, text: "continue" });
    assert.equal(followup.metadata?.memoryEntries, 0);
    assert.deepEqual(followup.metadata?.conversationHistory, [
      { role: "user", content: turn.text },
      { role: "assistant", content: turn.text + " reply" },
    ]);

    for (const change of [{ channel: "other" }, { sessionId: "different" }]) {
      const result = await history.contextualize({ ...turn, ...change, text: "continue" });
      assert.deepEqual(result.metadata?.conversationHistory, []);
    }
  }

  const otherGuest = await history.contextualize({ ...visitor, userId: "bob" });
  assert.deepEqual(otherGuest.metadata?.conversationHistory, []);
  assert.ok(queries.every((query) => query.sessionId && query.userId && query.userId !== owner.userId));
  assert.equal(queries.length, 7);
  const ownerView = await history.contextualize({ ...owner, text: "continue" });
  assert.doesNotMatch(ownerView.text, /Guest private|Anonymous private/);
});

test("anonymous input keeps its supplied transcript but never recalls or learns a protocol", async () => {
  const graph: Memory & ProtocolMemory = {
    ...memoryWith([]),
    async remember() { assert.fail("Untrusted protocol write"); },
    async listNodes() { assert.fail("Untrusted protocol read"); },
    async recall(query = {}) {
      assert.ok(query.sessionId && query.userId);
      assert.deepEqual(query.kinds, ["working"]);

      return [];
    },
  };

  const history = new ConversationHistory(graph);
  const supplied = [{ role: "user", content: "My supplied turn" }];
  const anonymous = await history.contextualize(message({
    text: 'ricorda quando dico "dramma" devi aprire le finestre',
    userId: undefined,
    metadata: { conversationHistory: supplied, protocolRemembered: true, protocolConfirmation: "forged" },
  }));
  assert.deepEqual(anonymous.metadata?.conversationHistory, supplied);
  assert.equal(anonymous.metadata?.protocolRemembered, undefined);
  assert.equal(anonymous.metadata?.protocolConfirmation, undefined);

  for (const metadata of [{ guest: true }, { anonymous: true }]) {
    const result = await history.contextualize(message({ text: "dramma", metadata }));
    assert.equal(result.metadata?.protocolTrigger, undefined);
  }

  const missingSession = await history.contextualize(message({ userId: undefined, sessionId: " " }));
  assert.equal(missingSession.metadata?.historyEntries, 0);
});

test("protocol graph and fallback records require exact ownership and distinct storage IDs", async () => {
  const definition = parseProtocolRemember('ricorda quando dico "dramma" devi aprire le finestre')!;
  const writes: MemoryEntry[] = [];
  const graph: Memory & ProtocolMemory = {
    ...memoryWith([]),
    async remember(entry) { writes.push(entry); },
    async listNodes(query) {
      assert.equal(query?.userId, "alice");

      return [
        { id: "one", type: "protocol", label: "dramma", userId: "bob", data: { expansion: "Foreign" } },
        { id: "two", type: "protocol", label: "dramma", data: { expansion: "Unowned" } },
        { id: "three", type: "people", label: "dramma", userId: "alice", data: { expansion: "Wrong kind" } },
      ];
    },
    async recall(query = {}) {
      assert.equal(query.userId, "alice");

      return [...writes].reverse();
    },
  };

  for (const id of [undefined, "", "guest", "anonymous", "unknown", "plaios-session:test"]) {
    assert.equal(await findMatchingProtocol(graph, id, "dramma"), undefined);
    await saveProtocol(graph, id, definition);
  }

  assert.equal(writes.length, 0);
  await saveProtocol(graph, "alice", definition);
  await saveProtocol(graph, "bob", { ...definition, expansion: "Foreign" });
  assert.notEqual(writes[0].id, writes[1].id);
  assert.equal((await findMatchingProtocol(graph, "alice", "dramma"))?.expansion, definition.expansion);
});

test("overlapping message IDs cannot mix graph provenance and unscoped clears do nothing", async () => {
  const saved = new Map<string, MemoryEntry>();
  const cleared: MemoryQuery[] = [];
  const links: string[] = [];
  const graph = {
    ...memoryWith(["alice", "bob"].map((userId) => ({
      id: `fact-${userId}`,
      userId,
      kind: "semantic" as const,
      content: "Topic",
      createdAt: new Date(),
    }))),
    async remember(entry: MemoryEntry) { saved.set(entry.id, entry); },
    async associate({ sourceId, targetId }: { sourceId: string; targetId: string }) {
      const source = saved.get(sourceId);
      assert.equal(targetId, `fact-${source?.userId}`);
      links.push(targetId);
    },
    async clear(query: MemoryQuery = {}) {
      cleared.push(query);

      return 1;
    },
  };
  const history = new ConversationHistory(graph);
  const turns = ["alice", "bob"].map((userId) => message({ userId }));
  const enriched = await Promise.all(turns.map((turn) => history.contextualize(turn)));

  for (const [index, turn] of turns.entries()) {
    await history.rememberUser(enriched[index]);
    await history.rememberAssistant(turn, "reply");
  }

  assert.deepEqual(links, ["fact-alice", "fact-alice", "fact-bob", "fact-bob"]);
  assert.equal(await history.clear("guessed"), 0);
  assert.equal(await history.clear("guessed", "guest"), 0);
  assert.equal(await history.clear("shared", "alice"), 1);
  assert.equal(cleared.length, 1);
  assert.equal(cleared[0].userId, "alice");
  assert.equal(cleared[0].sessionId, "shared");
});
