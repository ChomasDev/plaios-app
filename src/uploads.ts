import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, realpath, unlink, type FileHandle } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { InputAttachment } from "@plaios/core";

import { maxSingleUpload } from "./attachment-limits.js";
import { imageType } from "./message-attachments.js";
import type { ChatAttachmentDto } from "./types.js";

export { maxSingleUpload as MAX_UPLOAD_BYTES };

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MEDIA_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/;
const METADATA_BYTES = 2_048;
const INLINE_TEXT_BYTES = 64 * 1024;
const TOO_LARGE = `Files are limited to ${maxSingleUpload / 1024 / 1024} MB`;
const CREATE_PRIVATE = constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW | constants.O_RDWR;
const READ_PRIVATE = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
const TEXT_EXTENSIONS = new Set([
  ".txt", ".md", ".csv", ".json", ".yaml", ".yml", ".xml", ".log", ".ts", ".tsx",
  ".js", ".mjs", ".py", ".sh", ".sql", ".html", ".css", ".toml", ".ini",
]);
const RASTER_TYPES = new Map([
  [".png", "image/png"],
  [".jpeg", "image/jpeg"],
  [".jpg", "image/jpeg"],
  [".jfif", "image/jpeg"],
  [".webp", "image/webp"],
  [".gif", "image/gif"],
]);

/** Only raster images with matching headers may be served inline. */
export const IMAGE_TYPES = new Set(RASTER_TYPES.values());

export interface StoredUpload {
  attachment: ChatAttachmentDto;
  path: string;
}

// A plain object supplied by a caller must never grant the ability to read an arbitrary path.
const sources = new WeakMap<StoredUpload, string>();

function invalid(): never {
  throw new Error("Invalid upload");
}

function cleanName(value: string): string {
  if (typeof value !== "string" || /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}:]/u.test(value)) invalid();

  const name = value.replace(/[\\/]+/g, "_").trim();
  if (!name || name.length > 200 || name.endsWith(".")) invalid();

  const extension = extname(name);
  if (extension && !/^\.[a-z0-9][a-z0-9_-]{0,15}$/i.test(extension)) invalid();

  return name;
}

function cleanType(value: string, name: string): string {
  if (typeof value !== "string" || value.length > 512 || /[\p{Cc}\p{Cf}]/u.test(value)) invalid();

  const type = value.split(";", 1)[0]!.trim().toLowerCase() || "application/octet-stream";
  if (!MEDIA_TYPE.test(type)) invalid();

  const raster = RASTER_TYPES.get(extname(name).toLowerCase());
  if ((raster || IMAGE_TYPES.has(type)) && raster !== type) invalid();

  return type;
}

function payloadPath(directory: string, { id, name }: ChatAttachmentDto): string {
  const extension = extname(name).toLowerCase();

  // Existing uploads keep their paths. The old .json payload collided with its own sidecar.
  return join(directory, id + (extension === ".json" ? ".data.json" : extension));
}

async function ensureDirectory(path: string, create: boolean): Promise<void> {
  const entry = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (!create || error.code !== "ENOENT") throw error;
  });
  if (!entry) {
    await ensureDirectory(dirname(path), true);
    await mkdir(path, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
    });
  }

  if (!(entry ?? await lstat(path)).isDirectory() || await realpath(path) !== path) invalid();
}

async function directoryFor(directory: string, create = false): Promise<string> {
  // On macOS the system temp root itself can be an alias of /private/var.
  const temp = resolve(tmpdir());
  const path = directory.startsWith(temp + sep) ? join(await realpath(temp), relative(temp, directory)) : directory;
  await ensureDirectory(path, create);

  return path;
}

async function readBytes(file: FileHandle, size: number): Promise<Buffer> {
  const bytes = Buffer.alloc(size);
  let offset = 0;
  while (offset < size) {
    const { bytesRead } = await file.read(bytes, offset, size - offset, offset);
    if (!bytesRead) invalid();

    offset += bytesRead;
  }

  return bytes;
}

async function stillOwned(file: FileHandle, path: string): Promise<boolean> {
  const [created, current] = await Promise.all([file.stat(), lstat(path).catch(() => undefined)]);

  return created.dev === current?.dev && created.ino === current.ino;
}

async function checkContent(file: FileHandle, attachment: ChatAttachmentDto): Promise<void> {
  const stat = await file.stat();
  if (!stat.isFile() || stat.nlink !== 1 || !stat.size || stat.size !== attachment.size) invalid();

  if (IMAGE_TYPES.has(attachment.mediaType) && imageType(await readBytes(file, 12)) !== attachment.mediaType) {
    invalid();
  }

  if (stat.mode & 0o077) await file.chmod(0o600);
}

async function readMetadata(directory: string, id: string): Promise<ChatAttachmentDto> {
  const file = await open(join(directory, id + ".json"), READ_PRIVATE);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.nlink !== 1 || !stat.size || stat.size > METADATA_BYTES) invalid();

    const raw = JSON.parse((await readBytes(file, stat.size)).toString("utf8")) as ChatAttachmentDto;
    if (!raw || typeof raw !== "object" || Object.keys(raw).length !== 4 || raw.id !== id) invalid();

    const { name, mediaType, size } = raw;
    if (!Number.isSafeInteger(size) || size < 1 || size > maxSingleUpload) invalid();

    if (cleanName(name) !== name || cleanType(mediaType, name) !== mediaType) invalid();

    if (stat.mode & 0o077) await file.chmod(0o600);

    return { id, name, mediaType, size };
  } finally {
    await file.close();
  }
}

async function load(directory: string, id: string, expected?: StoredUpload) {
  const folder = await directoryFor(directory);
  const attachment = await readMetadata(folder, id);
  const path = payloadPath(folder, attachment);

  if (expected && (expected.path !== path || expected.attachment.name !== attachment.name ||
      expected.attachment.mediaType !== attachment.mediaType || expected.attachment.size !== attachment.size)) {
    invalid();
  }

  const file = await open(path, READ_PRIVATE);
  try {
    await checkContent(file, attachment);

    return { file, attachment, path };
  } catch (error) {
    await file.close();
    throw error;
  }
}

/** Recheck both files after lookup, before opening a stream or preparing a model input. */
async function reopen(upload: StoredUpload, expectedDirectory?: string): Promise<FileHandle> {
  const source = sources.get(upload);
  if (!source || (expectedDirectory && expectedDirectory !== source)) invalid();

  try {
    return (await load(source, upload.attachment.id, upload)).file;
  } catch {
    return invalid();
  }
}

async function* contents(upload: StoredUpload, directory: string) {
  const file = await reopen(upload, directory);
  try {
    yield* file.createReadStream({ start: 0, end: upload.attachment.size - 1, autoClose: false });
  } finally {
    await file.close();
  }
}

/** The host keeps only fully validated uploads available to the chat. */
export class UploadStore {
  private readonly directory: string;

  constructor(directory: string) {
    this.directory = resolve(directory);
  }

  async save(body: Readable, name: string, mediaType: string): Promise<ChatAttachmentDto> {
    const clean = cleanName(name);
    const attachment = {
      id: randomUUID(),
      name: clean,
      mediaType: cleanType(mediaType, clean),
      size: 0,
    };

    try {
      await this.write(body, attachment);

      return attachment;
    } catch (error) {
      if (error instanceof RangeError && error.message === TOO_LARGE) throw error;

      // Filesystem errors can contain the private upload directory or a partial file's ID.
      return invalid();
    }
  }

  private async write(body: Readable, attachment: ChatAttachmentDto): Promise<void> {
    const folder = await directoryFor(this.directory, true);
    const path = payloadPath(folder, attachment);
    const sidecar = join(folder, attachment.id + ".json");
    const payload = await open(path, CREATE_PRIVATE, 0o600);
    let metadata: FileHandle | undefined;

    try {
      await pipeline(body, async (source) => {
        for await (const chunk of source) {
          const bytes = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
          if (!(bytes instanceof Uint8Array)) invalid();

          attachment.size += bytes.byteLength;
          if (attachment.size > maxSingleUpload) throw new RangeError(TOO_LARGE);

          await payload.writeFile(bytes);
        }
      });
      await checkContent(payload, attachment);
      await ensureDirectory(folder, false);
      if (!await stillOwned(payload, path)) invalid();

      metadata = await open(sidecar, CREATE_PRIVATE, 0o600);
      await metadata.writeFile(JSON.stringify(attachment));
    } catch (error) {
      await ensureDirectory(folder, false);
      if (metadata && await stillOwned(metadata, sidecar)) await unlink(sidecar);

      if (await stillOwned(payload, path)) await unlink(path);

      throw error;
    } finally {
      await Promise.all([metadata?.close(), payload.close()]);
    }
  }

  async get(id: string): Promise<StoredUpload | undefined> {
    if (typeof id !== "string" || !ID.test(id)) return;

    try {
      const { path, file, attachment } = await load(this.directory, id);
      await file.close();
      const upload = Object.freeze({ path, attachment: Object.freeze(attachment) });
      sources.set(upload, this.directory);

      return upload;
    } catch {
      return;
    }
  }

  open(upload: StoredUpload): Readable {
    return Readable.from(contents(upload, this.directory), { objectMode: false });
  }
}

function isText({ mediaType, name }: ChatAttachmentDto): boolean {
  return mediaType.startsWith("text/") || /^application\/(?:json|xml|yaml|javascript|typescript|x-sh|sql)$/.test(mediaType)
    || TEXT_EXTENSIONS.has(extname(name).toLowerCase()) || name.endsWith(".env.example");
}

async function inlineText(file: FileHandle, size: number): Promise<string> {
  const bytes = await readBytes(file, size);
  if (bytes.includes(0)) return "";

  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes).trimEnd();
  } catch {
    return "";
  }

  let length = 3;
  for (const match of text.matchAll(/`+/g)) length = Math.max(length, match[0].length + 1);

  const fence = "`".repeat(length);

  return "\n" + fence + "\n" + text + "\n" + fence;
}

/** Only the typed provider input receives local paths. Image references are one-based. */
export async function agentInputFor(uploads: readonly StoredUpload[]): Promise<{ images: InputAttachment[]; note: string }> {
  if (!uploads.length) return { images: [], note: "" };

  const images: InputAttachment[] = [];
  const lines: string[] = [];
  for (const upload of uploads) {
    const file = await reopen(upload);
    try {
      const { attachment, path } = upload;
      const { name, mediaType, size } = attachment;
      let line = `- ${name} (${mediaType}, ${formatSize(size)})`;
      if (IMAGE_TYPES.has(mediaType)) {
        images.push({ type: "image", path, mediaType });
        line += " [attachment:" + images.length + "]";
      } else if (isText(attachment) && size <= INLINE_TEXT_BYTES) {
        line += await inlineText(file, size);
      }
      lines.push(line);
    } finally {
      await file.close();
    }
  }

  const count = uploads.length === 1 ? "a file" : uploads.length + " files";

  return { images, note: "\n\nThe user attached " + count + ":\n" + lines.join("\n") };
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;

  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;

  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
