import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import { isIP } from "node:net";
import type { DynamicAppConfig, DynamicComponentConfig } from "./types.js";

type PortConfig = Pick<DynamicComponentConfig, "instanceId" | "webPort">;
type Listener = { instanceId: string; server: Server };

const LOOPBACK = "127.0.0.1";
const STYLE = "html,body,iframe{display:block;width:100%;height:100%;margin:0;border:0}";
const STYLE_HASH = createHash("sha256").update(STYLE).digest("base64");

export class PluginPorts {
  private readonly main: URL;
  private readonly mainPort: number;
  private readonly listeners = new Map<number, Listener>();
  private failures = new Map<string, string>();
  private pending = Promise.resolve();

  constructor({ host, port }: DynamicAppConfig["server"]) {
    if (!isPort(port)) {
      throw new RangeError("Invalid Main port");
    }

    this.mainPort = port;
    this.main = new URL(`http://${mainHost(host)}:${port}`);
  }

  get errors(): ReadonlyMap<string, string> {
    return this.failures;
  }

  reconcile(components: readonly PortConfig[]): Promise<void> {
    const requested = new Map<number, string>();
    const errors = new Map<string, string>();

    for (const { instanceId, webPort } of components) {
      if (webPort === undefined || !instanceId) continue;

      if (!isPort(webPort)) {
        errors.set(instanceId, "webPort must be an integer between 1 and 65535");
        continue;
      }

      if (webPort === this.mainPort) {
        errors.set(instanceId, `Port ${webPort} is reserved for Main`);
        continue;
      }

      const owner = requested.get(webPort);
      if (owner) {
        const message = `Port ${webPort} is assigned to multiple plugins`;
        errors.set(owner, message);
        errors.set(instanceId, message);
        continue;
      }

      requested.set(webPort, instanceId);
    }

    // A conflicting reload must also retire the previous owner of the port.
    for (const [port, instanceId] of requested) {
      if (errors.has(instanceId)) requested.delete(port);
    }

    // Reload and shutdown can overlap. Apply their snapshots in call order.
    const apply = () => this.apply(requested, errors);
    this.pending = this.pending.then(apply, apply);

    return this.pending;
  }

  close(): Promise<void> {
    return this.reconcile([]);
  }

  private async apply(requested: Map<number, string>, errors: Map<string, string>) {
    this.failures = errors;

    for (const [port, { instanceId, server }] of this.listeners) {
      if (requested.get(port) === instanceId) continue;

      this.listeners.delete(port);
      await stop(server);
    }

    for (const [port, instanceId] of requested) {
      if (this.listeners.has(port)) continue;

      await this.start(port, instanceId);
    }
  }

  private async start(port: number, instanceId: string) {
    try {
      const server = pluginServer(port, this.main, instanceId);
      await once(server.listen({ host: LOOPBACK, port, exclusive: true }), "listening");
      this.listeners.set(port, { instanceId, server });

      server.on("error", (error) => {
        if (this.listeners.get(port)?.server !== server) return;

        this.failures.set(instanceId, portError(port, error));
        this.listeners.delete(port);
        void stop(server);
      });
    } catch (error) {
      this.failures.set(instanceId, portError(port, error));
    }
  }
}

function stop(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}

function portError(port: number, error: unknown): string {
  const code = error instanceof URIError ? "invalid instanceId" : (error as NodeJS.ErrnoException).code;

  return `Could not open ${LOOPBACK}:${port} (${code ?? "listen failed"})`;
}

function isPort(port: number): boolean {
  return Number.isInteger(port) && port > 0 && port <= 65535;
}

function mainHost(host: string): string {
  const version = isIP(host);
  if (version === 4 && host !== "0.0.0.0") return host;

  if (version === 6 && !host.includes("%")) {
    const address = new URL(`http://[${host}]`).hostname;

    if (address !== "[::]") return address;
  }

  return LOOPBACK;
}

function pluginServer(port: number, main: URL, instanceId: string): Server {
  const page = pluginPage(main, instanceId);
  const hosts = new Set([`${LOOPBACK}:${port}`, `localhost:${port}`]);

  if (port === 80) {
    hosts.add(LOOPBACK);
    hosts.add("localhost");
  }

  return createServer((request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "no-referrer");

    const host = request.headersDistinct.host;
    if (host?.length !== 1 || !hosts.has(host[0].toLowerCase())) {
      return response.writeHead(400).end();
    }

    if (request.method !== "GET") {
      return response.writeHead(405, { Allow: "GET" }).end();
    }

    if (request.url === "/health") {
      return response.writeHead(200, { "Content-Type": "application/json" }).end('{"status":"ok"}');
    }

    if (request.url !== "/") return response.writeHead(404).end();

    response.writeHead(page.status, page.headers).end(page.body);
  });
}

function pluginPage(main: URL, instanceId: string) {
  const src = `${main.origin}/#plugin/${encodeURIComponent(instanceId)}`;

  // Browsers reject IPv6 literals in frame-src. Keep the destination fixed without a wildcard.
  if (main.hostname.startsWith("[")) {
    return {
      status: 302,
      headers: {
        Location: src,
        "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
      },
      body: "",
    };
  }

  const policy = [
    "default-src 'none'",
    `style-src 'sha256-${STYLE_HASH}'`,
    `frame-src ${main.origin}`,
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");

  const body = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>PLAIOS plugin</title>
  <style>${STYLE}</style>
</head>
<body>
  <iframe title="PLAIOS plugin" referrerpolicy="no-referrer" src="${src}"></iframe>
</body>
</html>`;

  return {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": policy,
      "X-Frame-Options": "DENY",
    },
    body,
  };
}
