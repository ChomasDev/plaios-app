import assert from "node:assert/strict";
import test from "node:test";
import type { CanvasEntry } from "@plaios/core/domain";

import { ambienceAt, clock, dueSuggestions, minutesApart, momentOf, whenLabel } from "../web/src/features/canvas/moment.js";

const suggestion = (id: string, minuteOfDay: number, extra: Partial<CanvasEntry> = {}): CanvasEntry => ({
  id, instanceId: "home", dismissible: false, title: id, prompt: id, minuteOfDay, ...extra,
});

test("measures time of day the short way round midnight", () => {
  assert.equal(minutesApart(23 * 60 + 50, 10), 20);
  assert.equal(minutesApart(600, 540), 60);
});

test("keeps suggestions near now, nearest first, checking the weekday of the actual occurrence", () => {
  const now = new Date(2026, 8, 8, 23, 40);
  const due = dueSuggestions([
    suggestion("far", 12 * 60),
    suggestion("lights", 23 * 60 + 55),
    suggestion("past-midnight", 30, { weekdays: [3] }),
    suggestion("yesterday", 30, { weekdays: [2] }),
    suggestion("weekend", 23 * 60 + 40, { weekdays: [0, 6] }),
  ], now);
  assert.deepEqual(due.map((item) => item.suggestion.id), ["lights", "past-midnight"]);
  assert.equal(whenLabel(due[0]!), "tra 15 min");
  assert.equal(due[1]!.upcoming, true);
});

test("labels suggestions that already passed", () => {
  const [due] = dueSuggestions([suggestion("coffee", 8 * 60)], new Date(2026, 8, 7, 9, 30));
  assert.equal(whenLabel(due!), "1.5 h fa");
});

test("converts the component's local time to the viewer's clock and skips unsupported zones", () => {
  const now = new Date("2026-09-08T22:15:00Z");
  const due = dueSuggestions([
    suggestion("italy", 30, { timezone: "Europe/Rome", weekdays: [3] }),
    suggestion("utc", 30, { timezone: "UTC", weekdays: [2] }),
    suggestion("unknown", 30, { timezone: "Not/AZone" }),
  ], now);

  assert.deepEqual(due.map(({ suggestion }) => suggestion.id), ["italy"]);
  assert.equal(due[0]!.distance, 15);
  assert.equal(due[0]!.localMinute, momentOf(new Date("2026-09-08T22:30:00Z")).minute);
});

test("skips a missing spring hour and picks the nearest occurrence in a repeated autumn hour", () => {
  const entries = [suggestion("timer", 150, { timezone: "Europe/Rome" })];
  assert.deepEqual(dueSuggestions(entries, new Date("2026-03-29T00:50:00Z")), []);
  const [later] = dueSuggestions(entries, new Date("2026-10-25T01:25:00Z"));
  assert.equal(later?.distance, 5);
  assert.equal(later?.upcoming, true);
});

test("formats clocks and picks the sky by hour", () => {
  assert.equal(clock(-5), "23:55");
  assert.equal(clock(1440 + 75), "01:15");
  assert.equal(ambienceAt(2 * 60).dark, true);
  assert.equal(ambienceAt(19 * 60).greeting, "Buonasera");
});
