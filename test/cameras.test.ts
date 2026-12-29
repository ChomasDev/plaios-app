import assert from "node:assert/strict";
import test from "node:test";

import { cameraFeed, selectCameras } from "../web/src/features/cameras/camera-model.js";

const entrance = { domain: "camera", entityId: "camera.portone_est", name: "Ingresso", area: "Cortile", available: true };
const still = { entityId: entrance.entityId, image: "data:image/jpeg;base64,AQID", at: "2026-01-01T10:00:00Z" };

function gallery(entities: unknown[], snapshot: (id: string, size: string) => Promise<unknown>) {
  const feed = cameraFeed({ connected: true, entities, queries: { snapshot } });
  assert.equal(feed.status, "ready");
  return feed.cameras;
}

test("voice camera selection uses exact ids or all spoken words across name, area and slug", () => {
  const cameras = gallery([
    entrance,
    { ...entrance, entityId: "camera.lato_ovest", name: "Caffè" },
    { ...entrance, entityId: "camera.portone_est_due", area: "Garage" },
  ], async () => assert.fail("filtering must not load a still"));
  const ids = (filter: string) => selectCameras(cameras, filter).map((camera) => camera.entityId);
  assert.equal(ids("").length, 3);
  assert.deepEqual(ids("  CAMERA.Portone_Est "), ["camera.portone_est"]);
  assert.deepEqual(ids("cortile"), ["camera.portone_est", "camera.lato_ovest"]);
  assert.deepEqual(ids("caffe ovest"), ["camera.lato_ovest"]);
  assert.deepEqual(ids("Ingresso cortile"), ["camera.portone_est"]);
  for (const filter of ["camera.portone", "camera.*", "*", "ingresso*", "cortile nord", "garage ovest", "camera.missing"]) {
    assert.deepEqual(ids(filter), []);
  }
});

test("the voice gallery binds reads only to valid, available camera entities and exposes no controls", async () => {
  const calls: string[][] = [];
  const cameras = gallery([
    null, { ...entrance, domain: "light" }, { ...entrance, entityId: "light.portone" },
    { ...entrance, entityId: "camera.*" }, { ...entrance, entityId: "camera.foo/other" },
    { ...entrance, access_token: "private" }, entrance,
    { ...entrance, entityId: "camera.shed", available: false },
    { ...entrance, entityId: "camera.back", state: "unknown" },
    { ...entrance, entityId: "camera.side", state: "unavailable" },
  ], async (id, size) => {
    calls.push([id, size]);
    return { ...still, baseUrl: "private" };
  });
  assert.deepEqual(cameras.map((camera) => camera.entityId), [entrance.entityId, "camera.shed", "camera.back", "camera.side"]);
  assert.doesNotMatch(JSON.stringify(cameras), /private/);
  assert.ok(cameras.slice(1).every((camera) => !camera.snapshot));
  for (const size of ["card", "full"] as const) {
    assert.deepEqual(await cameras[0]!.snapshot!(size), { image: still.image, at: still.at });
  }
  assert.deepEqual(calls, [[entrance.entityId, "card"], [entrance.entityId, "full"]]);
});

test("rejects foreign frames, external URLs, active content and invalid capture times", async () => {
  for (const invalid of [
    { entityId: "camera.other" }, { at: "invalid" }, { image: "https://example.invalid/snapshot" },
    { image: "data:image/svg+xml;base64,AQID" }, { image: "data:image/png;base64,!" },
    { image: "data:image/jpeg;base64,A" }, { image: "" },
  ]) {
    const [camera] = gallery([entrance], async () => ({ ...still, ...invalid }));
    await assert.rejects(camera!.snapshot!("card"), /Immagine non valida/);
  }
});

test("offline, unsupported and empty camera lists stay distinct", () => {
  assert.deepEqual(cameraFeed({ connected: false, error: "private", entities: [entrance] }), { status: "offline" });
  assert.deepEqual(cameraFeed({ connected: true, entities: [entrance], actions: { control() {} } }), { status: "unsupported" });
  assert.deepEqual(gallery([], async () => still), []);
});
