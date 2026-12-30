import { createHash, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, Server } from "node:http";
import { isIP } from "node:net";
import type { Plugin } from "vite";

interface AdminAccessOptions {
  host: string;
  port: number;
  token?: string;
  origin?: string;
  listener?: Server;
}

const localFrames = "frame-ancestors 'self' http://127.0.0.1:* http://localhost:*";
const singleHeaders = [
  "host", "authorization", "origin", "referer",
  "sec-fetch-site", "sec-fetch-mode", "sec-fetch-dest",
];

function loopback(address?: string): boolean {
  const ip = address?.replace(/^::ffff:/i, "");

  return ip === "::1" || Boolean(ip?.startsWith("127.") && isIP(ip) === 4);
}

function proxyOrigin({ origin, token }: AdminAccessOptions): URL | undefined {
  if (origin === undefined) return;

  if (!token) {
    throw new Error("PLAIOS_ADMIN_ORIGIN requires PLAIOS_ADMIN_TOKEN.");
  }

  if (!/^https:\/\/[^\s\\/?#@*%]+\/?$/i.test(origin) || !URL.canParse(origin)) {
    throw new Error("PLAIOS_ADMIN_ORIGIN must be one exact HTTPS origin.");
  }

  return new URL(origin);
}

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

function credentials(token: string) {
  if (!/^[a-zA-Z0-9._~+/-]+=*$/.test(token)) {
    throw new Error("PLAIOS_ADMIN_TOKEN must be a non-empty bearer token.");
  }

  const basic = digest(Buffer.from(`plaios:${token}`).toString("base64"));
  const bearer = digest(token);

  return (header?: string) => {
    const match = header?.match(/^(Basic|Bearer) (\S+)$/i);

    if (!match) return false;

    const expected = match[1].toLowerCase() === "basic" ? basic : bearer;

    return timingSafeEqual(digest(match[2]), expected);
  };
}

function localOrigin(request: IncomingMessage, hosts: Set<string>, port?: number): string | undefined {
  if (!port || !loopback(request.socket.remoteAddress)) return;

  const authority = request.headers.host?.toLowerCase();
  const tls = "encrypted" in request.socket && request.socket.encrypted;
  const standardPort = port === (tls ? 443 : 80);

  for (const host of hosts) {
    if (authority === `${host}:${port}` || (standardPort && authority === host)) {
      return `${tls ? "https" : "http"}://${host}${standardPort ? "" : ":" + port}`;
    }
  }
}

function sameOrigin(request: IncomingMessage, expected: string, local: boolean): boolean {
  const { headers, method, url } = request;
  const { origin, referer } = headers;
  const site = headers["sec-fetch-site"];

  if (origin !== undefined && origin !== expected) return false;

  // Only the shell is embedded. The plugin and desktop subsequently call APIs from Main.
  if (local && method === "GET" && !origin && headers["sec-fetch-mode"] === "navigate") {
    const dest = headers["sec-fetch-dest"];

    if (dest === "iframe" && url === "/" && !referer) return true;

    if (dest === "document" && url === "/?embed" && (!referer || referer.startsWith("file:///"))) return true;
  }

  if (referer !== undefined) {
    if (!URL.canParse(referer)) return false;

    const source = new URL(referer);

    if (source.origin !== expected || source.username || source.password) return false;
  }

  const safe = method === "GET" || method === "HEAD";

  if (site !== undefined && site !== "same-origin") return safe && site === "none";

  if (safe || origin || referer || site === "same-origin") return true;

  // Native desktop calls send JSON. Never accept a simple browser form without an origin.
  const contentType = headers["content-type"]?.split(";", 1)[0].trim().toLowerCase();

  return contentType === "application/json" || Boolean(headers["x-file-name"]) ||
    /^Bearer /i.test(headers.authorization ?? "");
}

function isApi(url: string): boolean {
  return new URL(url, "http://main").pathname.startsWith("/api/");
}

export function adminAccess(options: AdminAccessOptions): Plugin {
  const proxy = proxyOrigin(options);
  const authorized = options.token === undefined ? undefined : credentials(options.token);
  const hosts = new Set(["localhost", "127.0.0.1", "[::1]"]);

  if (loopback(options.host) && isIP(options.host) === 4) hosts.add(options.host);

  function check(request: IncomingMessage, upgrade = false) {
    const { headers, headersDistinct, url } = request;

    if (!url?.startsWith("/") || url.startsWith("//") || url.includes("\\")) return 400;

    if (singleHeaders.some((name) => (headersDistinct[name]?.length ?? 0) > 1)) return 400;

    const authority = headers.host?.toLowerCase();
    const viaProxy = proxy && (authority === proxy.host || (!proxy.port && authority === `${proxy.hostname}:443`));
    const origin = viaProxy ? proxy.origin : localOrigin(request, hosts, options.port || request.socket.localPort);

    if (!origin) return 403;

    if (!authorized && Object.keys(headers).some((name) => name === "forwarded" || name.startsWith("x-forwarded-"))) {
      return 403;
    }

    if (upgrade && !headers.origin) return 403;

    if (!sameOrigin(request, origin, !viaProxy)) return 403;

    if (authorized && !authorized(headers.authorization)) return 401;

    return viaProxy ? "proxy" : "local";
  }

  return {
    name: "plaios-admin-access",
    enforce: "pre",
    config(config) {
      // Vite installs CORS before configureServer, including preflight short-circuits.
      const server = config.server ??= {};
      server.cors = false;
      server.allowedHosts = proxy ? [proxy.hostname] : [];

      if (server.middlewareMode && !options.listener) server.ws = false;

      const hmr = server.hmr;

      if (typeof hmr === "object" && (
        (hmr.server && hmr.server !== options.listener)
        || (hmr.port && hmr.port !== options.port)
      )) {
        throw new Error("Main must serve WebSocket upgrades on its own HTTP server.");
      }
    },
    configureServer(server) {
      // Upgrades skip Connect. Vite has already registered its own WebSocket listener.
      (options.listener ?? server.httpServer)?.prependListener("upgrade", (request) => {
        if (typeof check(request, true) === "number") request.socket.destroy();
      });

      server.middlewares.use((request, response, next) => {
        const access = check(request);
        response.setHeader("Vary", "Authorization, Origin, Sec-Fetch-Site");
        response.setHeader("X-Content-Type-Options", "nosniff");
        response.setHeader("Referrer-Policy", "same-origin");
        response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
        response.setHeader("Content-Security-Policy", access === "local" ? localFrames : "frame-ancestors 'self'");

        // Vite decides for the page code. Its 304 has no such header, and one set here would empty the browser's copy.
        if (typeof access === "number" || isApi(request.url!)) {
          response.setHeader("Cache-Control", "no-store");
        }

        if (typeof access !== "number") return next();

        if (access === 401) {
          response.setHeader("WWW-Authenticate", 'Basic realm="PLAIOS", charset="UTF-8"');
        }

        response.writeHead(access, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ error: access === 401 ? "Authentication required." : "Request denied." }));
      });
    },
  };
}
