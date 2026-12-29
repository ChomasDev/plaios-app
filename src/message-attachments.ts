import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { isAbsolute } from "node:path";
import type { AttachmentReader, InputAttachment } from "@plaios/core/domain";

import { maxAttachments, maxAttachmentBytes, maxSingleUpload } from "./attachment-limits.js";

interface Snapshot {
  bytes: Buffer;
  mediaType: string;
}

export function imageType(bytes: Buffer): string | undefined {
  if (bytes.length < 12) return;
  if (bytes.readBigUInt64BE() === 0x89504e470d0a1a0an) return "image/png";
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "image/jpeg";
  if (["GIF87a", "GIF89a"].includes(bytes.toString("latin1", 0, 6))) return "image/gif";
  if (bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP") return "image/webp";
}

async function snapshot(input: InputAttachment, remaining: number): Promise<Snapshot> {
  if (input.type !== "image" || !isAbsolute(input.path)) throw new Error("Invalid image reference");

  const file = await open(input.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);

  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.nlink !== 1 || !stat.size || stat.size > Math.min(remaining, maxSingleUpload)) {
      throw new Error("Invalid image file");
    }

    const bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < stat.size) {
      const result = await file.read(bytes, offset, stat.size - offset, offset);
      if (!result.bytesRead) throw new Error("Incomplete image");

      offset += result.bytesRead;
    }

    const mediaType = imageType(bytes);
    if (!mediaType || (input.mediaType && input.mediaType !== mediaType)) throw new Error("Unsupported image type");

    return { bytes, mediaType };
  } finally {
    await file.close();
  }
}

/** Bind approval and execution to the same bytes, even if an upload changes during review. */
export async function captureAttachments(images: readonly InputAttachment[], active: () => boolean) {
  if (images.length > maxAttachments) throw new Error("Too many images");

  const snapshots: Snapshot[] = [];
  const hash = createHash("sha256");
  let remaining = maxAttachmentBytes;

  for (const image of images) {
    if (!active()) throw new Error("Call cancelled");

    const entry = await snapshot(image, remaining);
    remaining -= entry.bytes.byteLength;
    hash.update(JSON.stringify([entry.mediaType, entry.bytes.byteLength])).update(entry.bytes);
    snapshots.push(entry);
  }

  let closed = false;
  const reader: AttachmentReader = Object.freeze({
    async readImage(position: number) {
      if (closed || !active()) throw new Error("Image access expired");
      if (!Number.isSafeInteger(position) || position < 1) return;

      const image = snapshots[position - 1];
      if (!image) return;

      return { bytes: new Uint8Array(image.bytes), mediaType: image.mediaType };
    },
  });

  return {
    reader,
    digest: hash.digest("hex"),
    close() {
      closed = true;
      snapshots.length = 0;
    },
  };
}
