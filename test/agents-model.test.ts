import assert from "node:assert/strict";
import test from "node:test";

import type { AgentGroupDto } from "../src/agent-activity-types.js";
import { agentsOf, headline, type AgentConversation } from "../web/src/features/agents/agents-model.js";

const now = Date.parse("2026-12-29T12:00:00Z");
const at = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
const run = (id: string, fields: Partial<AgentGroupDto> = {}): AgentGroupDto => ({
  id, title: `Richiesta ${id}`, status: "running", startedAt: at(5), toolCalls: 0, channel: "telegram", agents: [], ...fields,
});
const conversation = (id: string, fields: Partial<AgentConversation> = {}): AgentConversation => ({
  id, title: `Conversazione ${id}`, updatedAt: at(5), status: null, ...fields,
});

test("a conversation is one agent, however many requests it had", () => {
  const { active, finished } = agentsOf([
    run("2", { channel: "web", sessionId: "web", startedAt: at(1) }),
    run("1", { channel: "web", sessionId: "web", status: "done", endedAt: at(3) }),
  ], [conversation("web", { status: "working" })], now);

  assert.deepEqual(active.map(({ id, title, state }) => ({ id, title, state })), [{ id: "web", title: "Conversazione web", state: "work" }]);
  assert.equal(finished.length, 0);
});

test("an answer stays in sight until it is read, then moves to the finished ones", () => {
  const runs = [
    run("a", { channel: "web", sessionId: "a", status: "done", endedAt: at(2) }),
    run("b", { channel: "web", sessionId: "b", status: "failed", endedAt: at(2) }),
  ];
  const unread = agentsOf(runs, [conversation("a", { status: "completed" }), conversation("b", { status: "failed" })], now);
  const read = agentsOf(runs, [conversation("a"), conversation("b")], now);

  assert.deepEqual(unread.active.map(({ state }) => state).sort(), ["fail", "unread"]);
  assert.deepEqual(read.active, []);
  assert.deepEqual(read.finished.map(({ state }) => state).sort(), ["done", "fail"]);
});

test("who waits for the owner comes first, unless the question is old", () => {
  const { active } = agentsOf([run("t")], [
    conversation("ask", { status: "awaiting-input", updatedAt: at(60) }),
    conversation("old", { status: "awaiting-input", updatedAt: at(24 * 60) }),
  ], now);

  assert.deepEqual(active.map(({ id, state }) => [id, state]), [["ask", "wait"], ["t", "work"]]);
});

test("a request sent from this browser shows before the host lists it", () => {
  const before = agentsOf([], [conversation("new", { streamingSince: now - 1_000 })], now);
  const again = agentsOf([run("1", { channel: "web", sessionId: "new", status: "done", endedAt: at(3) })], [conversation("new", { streamingSince: now - 1_000 })], now);

  assert.equal(before.active[0]?.state, "work");
  assert.equal(again.active[0]?.state, "work");
  assert.equal(again.active[0]?.startedAt, at(1 / 60));
});

test("only the last day counts as finished", () => {
  const { finished } = agentsOf([
    run("a", { status: "done", endedAt: at(60) }),
    run("b", { status: "stopped", endedAt: at(90) }),
    run("c", { status: "done", endedAt: at(25 * 60) }),
  ], [], now);

  assert.deepEqual(finished.map(({ id }) => id).sort(), ["a", "b"]);
});

test("the headline names the most urgent thing first", () => {
  assert.equal(headline(2, 4), "Due agenti al lavoro, quattro cose da fare");
  assert.equal(headline(1, 0), "Un agente al lavoro, niente da fare per te");
  assert.equal(headline(0, 1), "Una cosa da fare, nessun agente al lavoro");
  assert.equal(headline(12, 0), "12 agenti al lavoro, niente da fare per te");
});
