import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, realpath, rename, rm, rmdir, type FileHandle } from "node:fs/promises";
import { join } from "node:path";
import type { ArtifactInput, ArtifactPublisher } from "@plaios/core/domain";

const maxBytes = 128 * 1024 * 1024;
const idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const mediaTypes = new Set([
  "image/jpeg", "image/png", "image/webp", "image/gif", "video/mp4", "video/webm",
  "audio/mpeg", "audio/mp4", "audio/wav", "audio/ogg", "application/pdf", "text/plain", "text/csv",
]);

export interface Download {
  file: FileHandle;
  name: string;
  mediaType: string;
  size: number;
}

function safeName(value: unknown): string {
  if (typeof value !== "string" || value.length > 180 || !value.trim() || /^\.{1,2}$/.test(value.trim()) ||
      /[\p{Cc}\p{Cf}\p{Cs}\\/]/u.test(value)) {
    throw new Error("Invalid download name");
  }

  return value.trim();
}

function checkId(id: string): void {
  if (typeof id !== "string" || !idPattern.test(id)) {
    throw new Error("Invalid artifact id");
  }
}

async function regularFile(path: string, limit: number) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);

  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > limit || stat.size === 0) {
      throw new Error("Invalid artifact");
    }

    return { file, size: stat.size };
  } catch (error) {
    await file.close();
    throw error;
  }
}

/** Publications live outside chat uploads. The host only serves fully committed pairs. */
export class ArtifactStore {
  constructor(
    private readonly root: string,
    readonly key: string,
  ) {
    if (!/^[a-f0-9]{64}$/.test(key)) throw new Error("Invalid storage key");
  }

  publisher(check: () => void): ArtifactPublisher {
    const url = (id: string) => {
      check();
      checkId(id);

      return "/api/artifacts/" + this.key + "/" + id;
    };

    return Object.freeze({
      url,
      publish: async (input: ArtifactInput) => {
        check();
        const id = randomUUID();
        await this.publish(id, input, check);

        return { id, url: url(id) };
      },
      remove: async (id: string) => {
        check();
        checkId(id);

        const download = await this.download(id);
        if (!download) {
          check();

          return false;
        }

        await download.file.close();
        const folder = await this.directory(false);
        check();

        await rm(join(folder, id, "metadata.json"), { force: true });
        await rm(join(folder, id, "content"), { force: true });
        // Never remove files that were not published by this store.
        await rmdir(join(folder, id)).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOTEMPTY" && error.code !== "ENOENT") throw error;
        });

        return true;
      },
    });
  }

  async download(id: string): Promise<Download | undefined> {
    try {
      checkId(id);
      const folder = join(await this.directory(false), id);
      if (!(await lstat(folder)).isDirectory()) return;

      const metadata = await regularFile(join(folder, "metadata.json"), 2048);
      const json = await metadata.file.readFile("utf8").finally(() => metadata.file.close());
      const entry = JSON.parse(json);
      const name = safeName(entry.name);
      if (!mediaTypes.has(entry.mediaType)) return;

      const data = await regularFile(join(folder, "content"), maxBytes);
      if (data.size !== entry.size) {
        await data.file.close();

        return;
      }

      return { ...data, name, mediaType: entry.mediaType };
    } catch {
      return;
    }
  }

  private async directory(create: boolean): Promise<string> {
    let path = await realpath(this.root);

    for (const part of [".agent-os", "artifacts", this.key]) {
      path = join(path, part);
      if (create) {
        await mkdir(path, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== "EEXIST") throw error;
        });
      }
      if (!(await lstat(path)).isDirectory()) throw new Error("Invalid artifact directory");
    }

    return path;
  }

  private async publish(id: string, input: ArtifactInput, check: () => void): Promise<void> {
    if (!input || typeof input !== "object" || Reflect.ownKeys(input).length !== 3 ||
        !["name", "bytes", "mediaType"].every((key) => Object.hasOwn(Object.getOwnPropertyDescriptor(input, key) ?? {}, "value"))) {
      throw new Error("Invalid artifact fields");
    }

    const name = safeName(input.name);
    const { bytes, mediaType } = input;

    if (!mediaTypes.has(mediaType) || !(bytes instanceof Uint8Array) || bytes.byteLength < 1 ||
        bytes.byteLength > maxBytes) {
      throw new Error("Invalid or oversized artifact");
    }

    const content = Buffer.from(bytes);
    if (!content.length || content.length > maxBytes) throw new Error("Invalid artifact size");

    const metadata = JSON.stringify({ name, mediaType, size: content.byteLength });
    const base = await this.directory(true);
    const pending = join(base, ".tmp-" + id);
    await mkdir(pending, { mode: 0o700 });

    try {
      for (const [fileName, data] of [["content", content], ["metadata.json", metadata]] as const) {
        const file = await open(join(pending, fileName), "wx", 0o600);

        try {
          await file.writeFile(data);
          await file.sync();
        } finally {
          await file.close();
        }
      }

      check();
      await rename(pending, join(base, id));
    } catch (error) {
      await rm(pending, { recursive: true, force: true });
      throw error;
    }
  }
}
