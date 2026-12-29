import assert from "node:assert/strict";
import test from "node:test";
import type { Database, DatabaseQuery, DatabaseRecord, MemoryEntry, MemoryQuery } from "@plaios/core/domain";

import type { ConversationSummaryDto } from "../src/types.js";
import { VoiceCalls, continuedCall, withCalls } from "../src/voice-calls.js";

const CALL = "voice-live-1";

function line(sessionId: string, role: "user" | "assistant", content: string, second: number, channel = "voice-live"): MemoryEntry {
  return {
    id: `${sessionId}-${second}-${role}`,
    kind: "working",
    content,
    sessionId,
    userId: "alice",
    createdAt: new Date(Date.UTC(2026, 11, 29, 21, 0, second)),
    metadata: { namespace: "chat-history", role, channel },
  };
}

function fixture(entries: MemoryEntry[]) {
  const rows = new Map<string, DatabaseRecord>();
  const queries: MemoryQuery[] = [];
  const database = {
    init: async () => undefined,
    get: async (_table: string, target: string | DatabaseQuery) => typeof target === "string" ? rows.get(target) : [...rows.values()],
    set: async (_table: string, id: string, value: DatabaseRecord) => { rows.set(id, value); return value; },
  } as unknown as Database;
  const calls = new VoiceCalls(() => database, async (query) => {
    queries.push(query);

    return entries.filter(({ sessionId, metadata }) =>
      (!query.sessionId || sessionId === query.sessionId) &&
      Object.entries(query.metadata ?? {}).every(([key, value]) => metadata?.[key] === value));
  });

  return { calls, queries, entries };
}

test("a voice chat reads as questions and answers, with the pieces of one sentence together", async () => {
  const { calls } = fixture([
    line(CALL, "assistant", "Ciao!", 0),
    line(CALL, "user", "Abbiamo un plugin per", 3),
    line(CALL, "user", "i progetti?", 5),
    line(CALL, "assistant", "Controllo.", 6),
    line(CALL, "assistant", "Sì, Project Brain.", 9),
    line(CALL, "user", "Grazie", 12),
  ].reverse());
  const call = await calls.get(CALL);

  assert.deepEqual(call?.turns.map(({ question, answer }) => [question, answer]), [
    ["", "Ciao!"],
    ["Abbiamo un plugin per i progetti?", "Controllo.\n\nSì, Project Brain."],
    ["Grazie", ""],
  ]);
  assert.equal(call?.title, "Abbiamo un plugin per i progetti?");
  assert.equal(call?.channel, "voice-live");
  assert.equal(call?.startedAt, "2026-12-29T21:00:00.000Z");
  assert.equal(call?.updatedAt, "2026-12-29T21:00:12.000Z");
  assert.equal(new Set(call?.turns.map(({ id }) => id)).size, 3);
});

test("the list follows a call that goes on, and keeps one that memory no longer reaches", async () => {
  const { calls, entries, queries } = fixture([
    line(CALL, "user", "Prima domanda?", 0),
    line(CALL, "assistant", "Vuoi altro?", 1),
    line("voice-echo-1", "user", "Accendi la luce", 30, "voice-echo"),
    line("telegram-1", "user", "Non è una chiamata", 40, "telegram"),
  ]);

  assert.deepEqual((await calls.list()).map(({ id, turnCount, status }) => ({ id, turnCount, status })), [
    { id: CALL, turnCount: 1, status: null },
    { id: "voice-echo-1", turnCount: 1, status: null },
  ]);
  const scanned = queries[0]!.limit!;

  entries.push(line(CALL, "user", "Seconda", 50));
  entries.splice(2, 1);
  queries.length = 0;
  const later = await calls.list();

  assert.deepEqual(later.map(({ id, turnCount }) => [id, turnCount]), [[CALL, 2], ["voice-echo-1", 1]]);
  assert.ok(queries[0]!.limit! < scanned, "after the first time only the newest lines are read");
  assert.ok(queries.every(({ reinforce }) => reinforce === false), "looking at the history does not change the memory");
});

test("another channel's conversation is never opened as a call", async () => {
  const { calls, queries } = fixture([line("telegram-1", "user", "Privato", 0, "telegram")]);

  assert.equal(await calls.get("telegram-1"), undefined);
  assert.equal(await calls.get("voice-live-unknown"), undefined);
  assert.equal(queries.length, 1);
});

test("a voice chat that goes on in writing stays one conversation", async () => {
  const { calls } = fixture([line(CALL, "user", "A voce", 0), line(CALL, "assistant", "Dimmi", 1), line(CALL, "user", "Per iscritto", 30, "web")]);
  const written: ConversationSummaryDto = {
    id: CALL, title: "Per iscritto", startedAt: "2026-12-29T21:00:30.000Z", updatedAt: "2026-12-29T21:00:40.000Z", turnCount: 1, status: "awaiting-input",
  };
  const other: ConversationSummaryDto = { ...written, id: "web-1", title: "Altra", updatedAt: "2026-12-29T22:00:00.000Z", status: null };

  assert.deepEqual(withCalls([written, other], await calls.list()), [
    other,
    { ...written, channel: "voice-live", title: "A voce", startedAt: "2026-12-29T21:00:00.000Z", turnCount: 2 },
  ]);

  const chat = { id: CALL, title: "Per iscritto", startedAt: written.startedAt, updatedAt: written.updatedAt, turns: [{ id: Date.parse(written.startedAt), question: "Per iscritto", answer: "Fatto?", components: [] }] };
  const whole = continuedCall(await calls.get(CALL), chat);
  assert.deepEqual(whole?.turns.map(({ question }) => question), ["A voce", "Per iscritto"]);
  assert.equal(whole?.title, "A voce");
  assert.equal(continuedCall(undefined, chat), chat);
});
