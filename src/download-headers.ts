import type { ServerResponse } from "node:http";

/** A private file may have a Unicode name. Only known inert media render inline. */
export function downloadHeaders(response: ServerResponse, name: string, mediaType: string, inline: boolean) {
  const mode = inline ? "inline" : "attachment";
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16));

  response.setHeader("content-type", mediaType);
  response.setHeader("content-disposition", mode + "; filename*=UTF-8''" + encoded);
  response.setHeader("x-content-type-options", "nosniff");
  response.setHeader("content-security-policy", "default-src 'none'; sandbox");
  response.setHeader("cache-control", "no-store");
}
