import type { IncomingMessage, ServerResponse } from "node:http";
import { pipeline } from "node:stream/promises";
import type { Download } from "./artifact-store.js";
import { downloadHeaders } from "./download-headers.js";

function range(header: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);

  if (!match || (!match[1] && !match[2])) return;

  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;

  if (start > end || start >= size) return;

  return { start, end };
}

/** The preview and file download share Main's authenticated origin. */
export async function sendArtifact(request: IncomingMessage, response: ServerResponse, download: Download) {
  const { file, mediaType, name, size } = download;

  try {
    const selection = request.headers.range ? range(request.headers.range, size) : { start: 0, end: size - 1 };
    response.setHeader("accept-ranges", "bytes");
    response.setHeader("cache-control", "no-store");
    if (!selection) {
      response.writeHead(416, { "content-range": "bytes */" + size }).end();

      return;
    }

    const { start, end } = selection;
    downloadHeaders(response, name, mediaType, /^(image|audio|video)\//.test(mediaType));
    response.setHeader("content-length", end - start + 1);
    if (request.headers.range) {
      response.statusCode = 206;
      response.setHeader("content-range", "bytes " + start + "-" + end + "/" + size);
    }

    if (request.method === "HEAD") {
      response.end();

      return;
    }

    await pipeline(file.createReadStream({ start, end, autoClose: false }), response);
  } catch {
    // A disconnected client must not leave the file open or trigger a second HTTP reply.
    response.destroy();
  } finally {
    await file.close();
  }
}
