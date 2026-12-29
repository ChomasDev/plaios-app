import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { link, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import test, { type TestContext } from "node:test";

import { MAX_UPLOAD_BYTES, UploadStore, agentInputFor } from "../src/uploads.js";

const png = Buffer.from("89504e470d0a1a0a0000000d", "hex");

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "plaios-uploads-"));
  const directory = join(root, ".agent-os", "uploads");
  const store = new UploadStore(directory);
  t.after(() => rm(root, { force: true, recursive: true }));

  async function save(name: string, type: string, data: Buffer | string) {
    const attachment = await store.save(Readable.from([Buffer.from(data)]), name, type);
    const uploaded = await store.get(attachment.id);
    assert.ok(uploaded);
    assert.deepEqual(uploaded.attachment, attachment);

    return uploaded;
  }

  return { root, directory, store, save };
}

test("only images have positional references and no paths or opaque upload IDs enter model text", async (t) => {
  const { directory, save } = await fixture(t);
  const notes = await save("../notes.txt", "text/plain; charset=utf-8", "line one\nline two\n");
  const photo = await save("photo.PNG", "IMAGE/PNG", png);
  const pdf = await save("report.pdf", "application/pdf", "%PDF");
  const other = await save("picture.jpg", "image/jpeg", Buffer.from("ffd8ff000000000000000000", "hex"));
  const files = [notes, photo, pdf, other];
  assert.equal(notes.attachment.name, ".._notes.txt");
  assert.equal(notes.attachment.mediaType, "text/plain");
  assert.equal(notes.attachment.size, 18);

  const { images, note } = await agentInputFor(files);
  assert.deepEqual(images, [
    { type: "image", path: photo.path, mediaType: "image/png" },
    { type: "image", path: other.path, mediaType: "image/jpeg" },
  ]);
  assert.match(note, /attached 4 files/);
  assert.match(note, /\.\._notes\.txt \(text\/plain, 18 B\)[^\n]*\n```\nline one\nline two\n```/);
  assert.match(note, /report\.pdf \(application\/pdf, 4 B\)/);
  assert.match(note, /photo\.PNG[^\n]*attachment:1/);
  assert.match(note, /picture\.jpg[^\n]*attachment:2/);
  assert.equal(note.match(/attachment:/g)?.length, 2);
  assert.equal(note.includes(directory), false);

  for (const { path, attachment } of files) {
    assert.equal(note.includes(path), false);
    assert.equal(note.includes(attachment.id), false);
  }

  assert.deepEqual(await agentInputFor([]), { note: "", images: [] });
});

test("JSON payloads survive restart without overwriting metadata and the store is private", async (t) => {
  const { directory, save } = await fixture(t);
  const data = '{"name":"example"}';
  const uploaded = await save("test.json", "application/json", data);
  const metadata = join(directory, uploaded.attachment.id + ".json");
  assert.notEqual(uploaded.path, metadata);
  assert.deepEqual(JSON.parse(await readFile(metadata, "utf8")), uploaded.attachment);

  if (process.platform !== "win32") {
    assert.equal((await stat(directory)).mode & 0o777, 0o700);
    for (const file of [metadata, uploaded.path]) assert.equal((await stat(file)).mode & 0o777, 0o600);
  }

  const fresh = new UploadStore(directory);
  const found = await fresh.get(uploaded.attachment.id);
  assert.ok(found);
  assert.equal((await buffer(fresh.open(found))).toString(), data);
  assert.ok((await agentInputFor([found])).note.includes(data));
});

test("invalid metadata never redirects a download or changes its published size or type", async (t) => {
  const { directory, store, save } = await fixture(t);
  const first = await save("first.txt", "text/plain", "alpha");
  const second = await save("other.txt", "text/plain", "bravo");
  const { id } = first.attachment;
  const path = join(directory, id + ".json");
  for (const invalid of ["../outside", "0".repeat(36), "-".repeat(36), id + "\n"]) {
    assert.equal(await store.get(invalid), undefined);
  }

  for (const bad of [
    { id: second.attachment.id }, { id: "../outside" }, { size: 2 }, { size: -1 }, { size: "5" },
    { name: "../first.txt" }, { name: "test.???" }, { name: "x\r\nheader.txt" }, { name: "." },
    { name: "x\u202efile.txt" }, { mediaType: "text/plain\nextra" }, { mediaType: "image/png" },
    { mediaType: "not-a-type" }, { path: "/outside" }, { name: null },
  ]) {
    await writeFile(path, JSON.stringify({ ...first.attachment, ...bad }));
    assert.equal(await store.get(id), undefined, JSON.stringify(bad));
  }

  await writeFile(path, " ".repeat(8192) + JSON.stringify(first.attachment));
  assert.equal(await store.get(id), undefined);
  await writeFile(path, JSON.stringify(first.attachment));
  await writeFile(first.path, "longer");
  assert.equal(await store.get(id), undefined);
  await assert.rejects(buffer(store.open(first)));
  await assert.rejects(agentInputFor([first]));
});

test("file reads reject forged handles and hard or symbolic links inserted after lookup", async (t) => {
  const { root, directory, store, save } = await fixture(t);
  const outside = join(root, "unrelated");
  await writeFile(outside, "other");
  const original = await save("test.txt", "text/plain", "hello");
  const forged = { ...original, path: outside };
  await assert.rejects(buffer(store.open(forged)));
  await assert.rejects(agentInputFor([forged]));

  for (const target of ["metadata", "content"]) {
    for (const replace of [symlink, link]) {
      const current = await save("test.txt", "text/plain", "hello");
      const { id } = current.attachment;
      const path = target === "content" ? current.path : join(directory, id + ".json");
      const replacement = join(root, randomUUID());
      await writeFile(replacement, target === "content" ? "other" : JSON.stringify(current.attachment));
      await rm(path);
      await replace(replacement, path);

      assert.equal(await store.get(id), undefined);
      await assert.rejects(buffer(store.open(current)));
      await assert.rejects(agentInputFor([current]));
    }
  }

  assert.equal(await readFile(outside, "utf8"), "other");
});

test("neither a symlink at the upload directory nor one in its parent redirects reads or writes", async (t) => {
  for (const level of [".agent-os", ".agent-os/uploads"]) {
    const { root, store, save } = await fixture(t);
    const current = await save("test.txt", "text/plain", "hello");
    const directory = join(root, level);
    const moved = join(root, "moved");
    await rename(directory, moved);
    await symlink(moved, directory, "dir");
    const before = await readdir(moved, { recursive: true });

    assert.equal(await store.get(current.attachment.id), undefined);
    await assert.rejects(buffer(store.open(current)));
    await assert.rejects(agentInputFor([current]));
    await assert.rejects(store.save(Readable.from(["new"]), "new.txt", "text/plain"));
    assert.deepEqual(await readdir(moved, { recursive: true }), before);
  }
});

test("mismatched or disguised image formats, empty files, and malformed names and types leave nothing behind", async (t) => {
  const { directory, store, save } = await fixture(t);
  await mkdir(directory, { recursive: true, mode: 0o700 });

  for (const [name, type, body] of [
    ["photo.png", "image/png", "<svg>content</svg>"],
    ["photo.jpg", "image/png", png],
    ["photo.png", "image/jpeg", png],
    ["photo.png", "text/plain", png],
    ["photo.???", "application/octet-stream", "test"],
    ["a\u202eb.txt", "text/plain", "test"],
    ["report.txt", "text/plain\r\nLocation: x", "test"],
    ["report.txt", "text/plain", ""],
    ["..", "text/plain", "test"],
  ] as const) {
    await assert.rejects(store.save(Readable.from([body]), name, type));
    assert.deepEqual(await readdir(directory), []);
  }

  const image = await save("valid.png", "image/png", png);
  await writeFile(image.path, Buffer.alloc(png.length));
  assert.equal(await store.get(image.attachment.id), undefined);
  await assert.rejects(agentInputFor([image]));
  await assert.rejects(buffer(store.open(image)));
});

test("text is bounded, valid UTF-8 only and inline fences cannot be closed by file content", async (t) => {
  const { save } = await fixture(t);
  const long = await save("long.txt", "text/plain", "X".repeat(65_537));
  const binary = await save("bad.txt", "text/plain", Buffer.from([255, 0, 120]));
  const short = await save("other.md", "text/markdown", "hi\n```\nend");
  const { note } = await agentInputFor([long, binary, short]);
  assert.equal(note.includes("XXXXX"), false);
  assert.equal(note.includes("\ufffd"), false);
  assert.match(note, /````\nhi\n```\nend\n````/);
});

test("oversized and interrupted uploads leave no data or metadata behind", async (t) => {
  const { directory, store } = await fixture(t);
  function* tooLarge() {
    const chunk = Buffer.alloc(1024 * 1024);
    for (let sent = 0; sent <= MAX_UPLOAD_BYTES; sent += chunk.length) yield chunk;
  }
  function* interrupted() {
    yield "partial";
    throw new Error("test stream interrupted");
  }

  await assert.rejects(store.save(Readable.from(tooLarge()), "big.bin", "application/octet-stream"), /limited to 25 MB/);
  await assert.rejects(store.save(Readable.from(interrupted()), "test.txt", "text/plain"));
  assert.deepEqual(await readdir(directory), []);
});

test("valid legacy uploads remain readable and loose file modes are tightened on access", async (t) => {
  const { directory, store } = await fixture(t);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const attachment = { id: randomUUID(), name: "notes.txt", mediaType: "text/plain", size: 5 };
  const path = join(directory, attachment.id + ".txt");
  const metadata = join(directory, attachment.id + ".json");
  await writeFile(path, "hello", { mode: 0o644 });
  await writeFile(metadata, JSON.stringify(attachment), { mode: 0o644 });

  const old = await store.get(attachment.id);
  assert.ok(old);
  assert.equal((await buffer(store.open(old))).toString(), "hello");
  if (process.platform !== "win32") {
    for (const file of [metadata, path]) assert.equal((await stat(file)).mode & 0o077, 0);
  }
});

test("a pre-existing metadata file is never overwritten or removed on commit failure", async (t) => {
  const { directory, store } = await fixture(t);
  let name = "";
  async function* collision() {
    const [payload] = await readdir(directory);
    name = payload!.replace(/\.txt$/, ".json");
    await writeFile(join(directory, name), "unrelated", { flag: "wx" });
    yield "hello";
  }

  await assert.rejects(store.save(Readable.from(collision()), "notes.txt", "text/plain"), (error: Error) => {
    assert.equal(error.message.includes(directory), false);
    assert.equal(error.message.includes(name), false);

    return true;
  });
  assert.deepEqual(await readdir(directory), [name]);
  assert.equal(await readFile(join(directory, name), "utf8"), "unrelated");
});

test("swapping the payload during the upload neither publishes nor deletes an unrelated replacement", async (t) => {
  const { directory, store } = await fixture(t);
  let name = "";
  async function* replaced() {
    yield "hello";
    [name] = await readdir(directory);
    const path = join(directory, name);
    await rm(path);
    await writeFile(path, "other");
  }

  await assert.rejects(store.save(Readable.from(replaced()), "notes.txt", "text/plain"));
  assert.deepEqual(await readdir(directory), [name]);
  assert.equal(await readFile(join(directory, name), "utf8"), "other");
});
