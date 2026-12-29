import assert from "node:assert/strict";
import test from "node:test";

import { MIN, fit, fullPlace, moved, pagePlace, panelPlace, resized } from "../web/src/features/windows/geometry.js";

const screen = { width: 1200, height: 800 };
const size = { width: 400, height: 300 };

test("a window never leaves the screen, whatever the drag", () => {
  const start = pagePlace(size, screen);

  for (const [dx, dy] of [[9_999, 9_999], [-9_999, -9_999]] as const) {
    const { x, y, width, height } = moved(start, dx, dy, screen);
    assert.ok(x >= 0 && x + width <= screen.width);
    assert.ok(y >= 56 && y + height <= screen.height);
    assert.deepEqual({ width, height }, size);
  }
});

test("windows opened one after the other do not cover each other", () => {
  assert.notDeepEqual(pagePlace(size, screen, 0), pagePlace(size, screen, 1));
});

test("an app opens clear of the voice in the corner", () => {
  const wide = { width: 1440, height: 900 };
  const app = pagePlace({ width: 640, height: 560 }, wide);

  assert.ok(app.x + app.width <= panelPlace({ width: 372, height: 236 }, wide).x);
});

test("resizing keeps the corner and stops at the edge and at the smallest size", () => {
  const start = { x: 500, y: 200, ...size };

  assert.deepEqual(resized(start, 50, 40, screen), { x: 500, y: 200, width: 450, height: 340 });
  assert.equal(resized(start, 9_999, 0, screen).width, screen.width - 500 - 8);
  assert.equal(resized(start, -9_999, 0, screen).width, MIN.width);
});

test("a phone gets a smaller window, not one that overflows", () => {
  const phone = { width: 390, height: 700 };
  const place = fit({ x: 300, y: 600, width: 700, height: 900 }, phone);

  assert.ok(place.x + place.width <= phone.width && place.y + place.height <= phone.height);
  assert.deepEqual(fullPlace(phone), fit({ x: 0, y: 0, width: 390, height: 700 }, phone));
});
