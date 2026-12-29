import assert from "node:assert/strict";
import test from "node:test";

import { GAP, PERSPECTIVE, bendAt, centreFirst, columnCount, fitTo, masonry, type Box } from "../web/src/features/canvas/layout.js";
import { canvasWidgets } from "../web/src/features/canvas/widgets.js";
import type { RuntimeComponentDto } from "../src/types.js";

const card = (height: number, width = 380): Box => ({ width, height });

test("Canvas loads only opted-in widgets, linking other useful summaries without probing their bridges", () => {
  function component(instanceId: string, canvas?: "scene" | "chat"): RuntimeComponentDto {
    return {
      instanceId, kind: "input", id: "reader.input", packageId: "reader", packageName: "Reader", title: "Reader",
      version: "1", config: {}, hasDataBridge: true, enabled: true,
      web: { canvas, exportName: "default", moduleUrl: "/unused.js" },
    };
  }
  const components = [
    component("floating", "scene"),
    component("inline", "chat"),
    component("no-widget"),
    component("has-suggestion"),
    component("empty"),
    { ...component("headless"), web: undefined },
    { ...component("disabled", "scene"), enabled: false },
    { ...component("broken", "chat"), runtimeError: "offline" },
  ];
  const entries = [...components, component("removed")].map(({ instanceId }) => ({
    instanceId,
    summary: { title: instanceId, description: instanceId === "empty" ? "" : "news" },
  }));
  const { widgets, summaries } = canvasWidgets(components, entries, new Set(["has-suggestion"]));

  assert.deepEqual(widgets.map((item) => item.instanceId), ["floating", "inline"]);
  assert.deepEqual(summaries.map((item) => item.instanceId), ["no-widget", "headless"]);
});

test("fills columns from the middle outwards", () => {
  assert.deepEqual(centreFirst(1), [0]);
  assert.deepEqual(centreFirst(3), [1, 0, 2]);
  assert.deepEqual(centreFirst(4), [1, 2, 0, 3]);
});

test("picks one column on phones and more for wide, crowded screens", () => {
  assert.equal(columnCount(6, { width: 390, height: 700 }), 1);
  assert.equal(columnCount(1, { width: 1280, height: 560 }), 1);
  assert.equal(columnCount(10, { width: 1232, height: 564 }), 4);
  assert.ok(columnCount(3, { width: 1232, height: 564 }) <= 3);
});

test("places the most relevant card in the middle column and never overlaps two cards", () => {
  const boxes = [card(150), card(180), card(160), card(300), card(420, 540), card(240), card(0), card(200)];
  const { placed } = masonry(boxes, 3);
  const columns = [...new Set(placed.filter((spot) => !spot.hidden).map((spot) => spot.x))].sort((x, y) => x - y);
  assert.equal(columns.length, 3);
  assert.equal(placed[0]!.x, columns[1], "the first card is in the middle column");
  assert.equal(placed[6]!.hidden, true, "a card that rendered nothing takes no room");
  const visible = placed.map((spot, index) => ({ spot, box: boxes[index]! })).filter(({ spot }) => !spot.hidden);
  for (let a = 0; a < visible.length; a += 1) {
    for (let b = a + 1; b < visible.length; b += 1) {
      const one = visible[a]!, two = visible[b]!;
      const apartX = Math.abs(one.spot.x - two.spot.x) >= (one.box.width + two.box.width) / 2 + GAP - 1;
      const apartY = Math.abs(one.spot.y - two.spot.y) >= (one.box.height + two.box.height) / 2 + GAP - 1;
      assert.ok(apartX || apartY, `cards ${a} and ${b} overlap`);
    }
  }
});

test("zooms out until every card, as perspective draws it, fits the free area", () => {
  const boxes = Array.from({ length: 10 }, (_, index) => card(160 + (index % 4) * 70));
  const area = { width: 1232, height: 564 };
  const layout = masonry(boxes, columnCount(boxes.length, area));
  const fit = fitTo(layout, boxes, area);
  assert.ok(fit.zoom < 1);
  layout.placed.forEach((spot, index) => {
    const scale = PERSPECTIVE / (PERSPECTIVE - spot.z) * fit.zoom;
    const box = boxes[index]!;
    const left = (spot.x - box.width / 2) * scale + fit.offsetX * fit.zoom;
    const right = (spot.x + box.width / 2) * scale + fit.offsetX * fit.zoom;
    const top = (spot.y - box.height / 2) * scale + fit.offsetY * fit.zoom;
    const bottom = (spot.y + box.height / 2) * scale + fit.offsetY * fit.zoom;
    assert.ok(left >= -area.width / 2 - 1 && right <= area.width / 2 + 1, `card ${index} leaves the screen sideways`);
    assert.ok(top >= -area.height / 2 - 1 && bottom <= area.height / 2 + 1, `card ${index} leaves the screen vertically`);
  });
});

test("never zooms in past life size when there is room", () => {
  const boxes = [card(150)];
  assert.equal(fitTo(masonry(boxes, 1), boxes, { width: 1200, height: 700 }).zoom, 1);
});

test("the globe leaves the centre flat and bends the edges away", () => {
  const area = { width: 1000, height: 600 };
  const centre = bendAt(0, 0, area);
  assert.ok(centre.z === 0);
  assert.equal(centre.scale, 1);
  const right = bendAt(500, 0, area);
  assert.ok(right.rotateY > 0 && right.z < 0 && right.scale < 1);
  assert.equal(bendAt(-500, 0, area).rotateY, -right.rotateY);
  assert.ok(bendAt(0, 300, area).rotateX < 0);
});
