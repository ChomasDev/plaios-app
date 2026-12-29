import assert from "node:assert/strict";
import test from "node:test";

import { logLines } from "../web/src/features/agents/agent-log.js";
import { briefOf, toolName } from "../web/src/features/agents/step-labels.js";
import type { ChatStep } from "../src/types.js";

const at = (second: number) => `2026-12-29T10:00:${String(second).padStart(2, "0")}.000Z`;
const steps: ChatStep[] = [
  { id: "a", kind: "agent", label: "Voli da Malpensa", status: "done", detail: "9 voli", startedAt: at(1), endedAt: at(9) },
  { id: "b", kind: "tool", label: "search_web", status: "failed", parentId: "a", input: "{\n  \"query\": \"MXP LIS\"\n}", output: "timeout", startedAt: at(2), endedAt: at(4) },
  { id: "p", kind: "todo", label: "Piano", status: "done", items: [] },
  { id: "t", kind: "thought", label: "Thought", status: "done", output: "Due\naeroporti", startedAt: at(0), endedAt: at(1) },
];

test("the log tells the work in time order, with the errors marked", () => {
  assert.deepEqual(logLines(steps).map(({ level, source, text }) => [level, source, text]), [
    ["info", "pensiero", "Due aeroporti"],
    ["info", "subagente", "avviato: Voli da Malpensa"],
    ["info", "search_web (subagente)", "{ \"query\": \"MXP LIS\" }"],
    ["error", "search_web (subagente)", "timeout (2s)"],
    ["info", "subagente", "9 voli (8s)"],
  ]);
  assert.equal(logLines(steps, "a").length, 2);
});

test("a call is told by its words, even when its arguments arrive cut", () => {
  assert.equal(briefOf("{ \"limit\": 5, \"query\": \"voli \\\"diretti\\\" BGY\" }"), "voli \"diretti\" BGY");
  assert.equal(briefOf("{ \"query\": \"una ricerca lunghissima che fin…"), "una ricerca lunghissima che fin…");
  assert.equal(briefOf("{ \"limit\": 5 }"), "");
  assert.equal(briefOf("testo semplice"), "testo semplice");
  assert.equal(toolName("search_web"), "Ricerca sul web");
  assert.equal(toolName("my_new_tool"), "My new tool");
});
