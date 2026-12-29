import assert from "node:assert/strict";
import { once } from "node:events";
import { link, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

import { sendArtifact } from "../src/artifact-response.js";
import { ArtifactStore } from "../src/artifact-store.js";

const key = "a".repeat(64);

function sample() {
  return { name: "schema dell’autore.png", mediaType: "image/png", bytes: Buffer.from("0123456789") };
}

async function setup(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "plaios-artifacts-"));
  const folder = join(root, ".agent-os", "artifacts", key);
  const lifecycle = new AbortController();
  const store = new ArtifactStore(root, key);
  const publisher = store.publisher(() => lifecycle.signal.throwIfAborted());
  t.after(() => rm(root, { force: true, recursive: true }));

  return { root, folder, lifecycle, store, publisher };
}

test("a publication is a complete private snapshot and can only be removed by its own publisher", async (t) => {
  const { root, folder, publisher, store } = await setup(t);
  const input = sample();
  const pending = publisher.publish(input);
  input.bytes.fill(0);
  const { id, url } = await pending;

  assert.deepEqual(Object.keys(publisher).sort(), ["publish", "remove", "url"]);
  assert.equal(publisher.url(id), url);
  assert.equal(url, "/api/artifacts/" + key + "/" + id);
  const other = new ArtifactStore(root, "b".repeat(64));
  assert.equal(await other.download(id), undefined);
  assert.equal(await other.publisher(() => {}).remove(id), false);

  const download = await new ArtifactStore(root, key).download(id);
  assert.ok(download);
  assert.equal(download.size, 10);
  assert.equal(download.mediaType, input.mediaType);
  assert.equal(download.name, input.name);
  assert.equal(await download.file.readFile("utf8"), "0123456789");
  await download.file.close();

  if (process.platform !== "win32") {
    assert.equal((await stat(folder)).mode & 0o077, 0);
    for (const name of ["content", "metadata.json"]) {
      assert.equal((await stat(join(folder, id, name))).mode & 0o077, 0);
    }
  }

  assert.equal(await publisher.remove(id), true);
  assert.equal(await publisher.remove(id), false);
  assert.equal(await store.download(id), undefined);
  assert.deepEqual(await readdir(folder), []);
});

test("unknown paths, active document formats, malformed names and getters fail before publication", async (t) => {
  const { root, publisher, store } = await setup(t);
  assert.throws(() => new ArtifactStore(root, "../other"));
  for (const id of ["", "not-an-id", "../x", "00000000-0000-0000-0000-000000000000"]) {
    assert.throws(() => publisher.url(id), /Invalid artifact id/);
    await assert.rejects(publisher.remove(id));
    assert.equal(await store.download(id), undefined);
  }

  for (const name of ["  ", ".", "..", "a".repeat(181), "other/file", "a\\b", "a\r\nb", "a\u202eb", "\ud800"]) {
    await assert.rejects(publisher.publish({ ...sample(), name }), /Invalid download name/);
  }

  for (const input of [
    { ...sample(), path: "/outside" },
    { ...sample(), ownerId: "owner" },
    { ...sample(), bytes: new Uint8Array() },
    { ...sample(), mediaType: "text/html" },
    { ...sample(), mediaType: "image/svg+xml" },
    { ...sample(), mediaType: "text/plain\nX-Test: true" },
  ]) await assert.rejects(publisher.publish(input), /Invalid/);

  let called = false;
  await assert.rejects(publisher.publish({
    ...sample(),
    get name() { called = true; return "dynamic"; },
  }), /Invalid artifact fields/);

  assert.equal(called, false);
  assert.deepEqual(await readdir(root), []);
});

test("revoked work cannot commit a partly written file, mint links or remove completed files", async (t) => {
  const { lifecycle, folder, publisher, store } = await setup(t);
  const { id } = await publisher.publish(sample());
  const pending = publisher.publish(sample());
  lifecycle.abort();
  await assert.rejects(pending, /aborted/);
  await assert.rejects(publisher.remove(id), /aborted/);
  assert.throws(() => publisher.url(id), /aborted/);
  await assert.rejects(publisher.publish(sample()), /aborted/);
  assert.deepEqual(await readdir(folder), [id]);
  const existing = await store.download(id);
  assert.ok(existing);
  await existing.file.close();
});

test("tampering, links and mismatched sizes make a download unavailable", async (t) => {
  const { root, folder, publisher, store } = await setup(t);
  const unrelated = join(root, "unrelated");
  await writeFile(unrelated, "abcdefghij");

  for (const file of ["content", "metadata.json"]) {
    for (const makeLink of [link, symlink]) {
      const { id } = await publisher.publish(sample());
      const target = join(folder, id, file);
      await rm(target);
      await makeLink(unrelated, target);
      assert.equal(await store.download(id), undefined);
      assert.equal(await publisher.remove(id), false);
    }
  }

  const truncated = await publisher.publish(sample());
  await writeFile(join(folder, truncated.id, "content"), "123");
  assert.equal(await store.download(truncated.id), undefined);

  const bad = await publisher.publish(sample());
  await writeFile(join(folder, bad.id, "metadata.json"), "{");
  assert.equal(await store.download(bad.id), undefined);

  const extra = await publisher.publish(sample());
  await writeFile(join(folder, extra.id, "unexpected"), "preserve");
  assert.equal(await publisher.remove(extra.id), true);
  assert.equal(await readFile(join(folder, extra.id, "unexpected"), "utf8"), "preserve");

  const redirected = await publisher.publish(sample());
  await rm(join(folder, redirected.id), { recursive: true });
  await symlink(join(folder, extra.id), join(folder, redirected.id), "dir");
  assert.equal(await store.download(redirected.id), undefined);
  assert.equal(await readFile(unrelated, "utf8"), "abcdefghij");
});

test("no parent of the publication directory can be a symbolic link", async (t) => {
  const { publisher, root } = await setup(t);
  await mkdir(join(root, "other"));
  await symlink(join(root, "other"), join(root, ".agent-os"), "dir");
  await assert.rejects(publisher.publish(sample()), /Invalid artifact directory/);
  assert.deepEqual(await readdir(join(root, "other")), []);
});

test("GET, HEAD and valid single ranges serve bounded media and reject empty or multipart ranges", async (t) => {
  const { publisher, store } = await setup(t);
  const { id } = await publisher.publish(sample());
  const document = await publisher.publish({ ...sample(), name: "l'autore (1).pdf", mediaType: "application/pdf" });
  const server = createServer(async (req, res) => {
    const download = await store.download(req.url === "/document" ? document.id : id);
    if (!download) return res.writeHead(404).end();

    await sendArtifact(req, res, download);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.close();
    server.closeAllConnections();
    await once(server, "close");
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const url = "http://127.0.0.1:" + address.port;
  const full = await fetch(url);
  assert.equal(full.status, 200);
  assert.equal(full.headers.get("content-type"), "image/png");
  assert.equal(full.headers.get("content-length"), "10");
  assert.equal(full.headers.get("cache-control"), "no-store");
  assert.equal(full.headers.get("accept-ranges"), "bytes");
  assert.equal(full.headers.get("x-content-type-options"), "nosniff");
  assert.match(full.headers.get("content-security-policy")!, /sandbox/);
  assert.match(full.headers.get("content-disposition")!, /^inline; filename\*=UTF-8''schema%20dell%E2%80%99autore\.png$/);
  assert.equal(await full.text(), "0123456789");

  const head = await fetch(url + "/document", { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("content-length"), "10");
  assert.match(head.headers.get("content-disposition")!, /^attachment; filename\*=UTF-8''l%27autore%20%281%29\.pdf$/);
  assert.equal(await head.text(), "");

  for (const [range, body, selection] of [
    ["bytes=0-0", "0", "0-0"], ["bytes=3-5", "345", "3-5"], ["bytes=8-", "89", "8-9"],
    ["bytes=-3", "789", "7-9"], ["bytes=8-99", "89", "8-9"], ["bytes=-90", "0123456789", "0-9"],
  ]) {
    const response = await fetch(url, { headers: { range } });
    assert.equal(response.status, 206);
    assert.equal(response.headers.get("content-range"), "bytes " + selection + "/10");
    assert.equal(response.headers.get("content-length"), String(body.length));
    assert.equal(await response.text(), body);
  }

  for (const range of ["bytes=-0", "bytes=-", "bytes=10-", "bytes=8-2", "bytes=0-1,4-5", "letters=0-1"]) {
    const response = await fetch(url, { headers: { range } });
    assert.equal(response.status, 416);
    assert.equal(response.headers.get("content-range"), "bytes */10");
    assert.equal(await response.text(), "");
  }
});
