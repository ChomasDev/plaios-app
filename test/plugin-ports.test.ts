import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer, request, type IncomingMessage, type RequestOptions } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { text } from "node:stream/consumers";
import test, { type TestContext } from "node:test";
import { PluginPorts } from "../src/plugin-ports.js";

const LOOPBACK = "127.0.0.1";

async function reserve(port = 0) {
  const server = createServer((_, response) => response.writeHead(503).end());
  await once(server.listen(port, LOOPBACK), "listening");

  return {
    port: (server.address() as AddressInfo).port,
    close: () => server.listening ? server[Symbol.asyncDispose]() : undefined,
  };
}

async function availablePort() {
  const socket = await reserve();
  await socket.close();

  return socket.port;
}

async function setup(t: TestContext, host = "0.0.0.0") {
  const main = await reserve();
  t.after(main.close);

  const ports = new PluginPorts({ host, port: main.port });
  t.after(() => ports.close());

  return { ports, mainPort: main.port, webPort: await availablePort() };
}

async function send(port: number, path = "/", options: RequestOptions = {}) {
  const client = request({
    host: LOOPBACK,
    port,
    path,
    agent: false,
    ...options,
  });
  const [response] = await once(client.end(), "response") as [IncomingMessage];

  return {
    status: response.statusCode,
    headers: response.headers,
    body: await text(response),
  };
}

test("serves a static shell and a minimal health check without serializing plugin data", async (t) => {
  const { ports, mainPort, webPort } = await setup(t);
  const instanceId = 'input:one/à?#"><script>alert(1)</script>';
  const component = { instanceId, webPort, config: { key: "private token" } };
  await ports.reconcile([component, { instanceId: "no-port" }]);
  assert.equal(ports.errors.size, 0);

  const origin = `http://${LOOPBACK}:${mainPort}`;
  const { status, headers, body } = await send(webPort);
  assert.equal(status, 200);
  assert.match(headers["content-type"]!, /^text\/html/);
  assert.equal(headers["cache-control"], "no-store");
  assert.equal(headers["x-content-type-options"], "nosniff");
  assert.equal(headers["referrer-policy"], "no-referrer");
  assert.equal(headers["access-control-allow-origin"], undefined);
  assert.ok(body.includes(`src="${origin}/#plugin/${encodeURIComponent(instanceId)}"`));
  assert.match(body, /<iframe title="[^"]+"/);
  assert.doesNotMatch(body, /private token|<script|no-port/);

  const style = body.match(/<style>(.*?)<\/style>/)![1];
  const hash = createHash("sha256").update(style).digest("base64");
  const policy = String(headers["content-security-policy"]).split("; ");
  assert.ok(policy.includes("default-src 'none'"));
  assert.ok(policy.includes("frame-ancestors 'none'"));
  assert.ok(policy.includes(`frame-src ${origin}`));
  assert.ok(policy.includes(`style-src 'sha256-${hash}'`));

  const health = await send(webPort, "/health");
  assert.equal(health.status, 200);
  assert.equal(health.headers["content-type"], "application/json");
  assert.deepEqual(JSON.parse(health.body), { status: "ok" });
});

test("rejects ambiguous hosts, arbitrary URLs, API paths and mutations", async (t) => {
  const { ports, webPort } = await setup(t);
  await ports.reconcile([{ instanceId: "one", webPort }]);

  const valid = `${LOOPBACK}:${webPort}`;
  const hostile = `other.example:${webPort}`;
  for (const host of [hostile, LOOPBACK, `${LOOPBACK}:1`, `${valid}@other.example`]) {
    const response = await send(webPort, "/health", { headers: { Host: host } });
    assert.equal(response.status, 400, host);
  }

  const duplicate = await send(webPort, "/", { headers: ["Host", valid, "Host", hostile] });
  assert.equal(duplicate.status, 400);
  assert.equal((await send(webPort, "/", { setHost: false })).status, 400);

  for (const path of [
    "/api/runtime",
    "/api/logs",
    "//other.example",
    "http://other.example/",
    "/?url=x",
    "/../health",
  ]) {
    const response = await send(webPort, path);
    assert.equal(response.status, 404, path);
    assert.equal(response.body, "");
  }

  const post = await send(webPort, "/", { method: "POST" });
  assert.equal(post.status, 405);
  assert.equal(post.headers.allow, "GET");
});

test("only explicit server IPs can change the fixed Main origin", async (t) => {
  for (const [host, target] of [
    ["0.0.0.0", LOOPBACK],
    ["::", LOOPBACK],
    ["untrusted.example", LOOPBACK],
    ["192.0.2.10", "192.0.2.10"],
    ["fe80::a%en0", LOOPBACK],
  ]) {
    const { ports, mainPort, webPort } = await setup(t, host);
    await ports.reconcile([{ instanceId: "web", webPort }]);

    const response = await send(webPort, "/", {
      headers: { Host: `localhost:${webPort}`, "X-Forwarded-Host": "other.example" },
    });
    assert.equal(response.status, 200);
    assert.ok(response.body.includes(`src="http://${target}:${mainPort}/#plugin/web"`), host);
    assert.doesNotMatch(response.body, /other\.example/);
    await ports.close();
  }
});

test("uses a fixed redirect for explicit IPv6 targets that CSP cannot frame", async (t) => {
  const { ports, mainPort, webPort } = await setup(t, "2001:db8::7");
  await ports.reconcile([{ instanceId: "input:/#test", webPort }]);

  const response = await send(webPort, "/", { headers: { "X-Forwarded-Host": "other.example" } });
  assert.equal(response.status, 302);
  const target = `http://[2001:db8::7]:${mainPort}/#plugin/input%3A%2F%23test`;
  assert.equal(response.headers.location, target);
  assert.equal(response.body, "");
  assert.equal((await send(webPort, "/health")).status, 200);
  assert.equal((await send(webPort, "/api/runtime")).status, 404);
});

test("records bad ports and malformed routes without opening a listener", async (t) => {
  const { ports, webPort } = await setup(t);
  const invalid = [0, -1, 1.5, 65_536, NaN].map((value) => ({
    instanceId: String(value),
    webPort: value,
  }));
  await ports.reconcile([...invalid, { instanceId: "\uD800", webPort }]);

  for (const { instanceId } of invalid) {
    assert.match(ports.errors.get(instanceId)!, /1 and 65535/);
  }

  assert.match(ports.errors.get("\uD800")!, /invalid instanceId/);
  await assert.rejects(send(webPort), { code: "ECONNREFUSED" });
});

test("reports collisions per instance, retires ambiguous routes and retries freed ports", async (t) => {
  const busy = await reserve();
  t.after(busy.close);
  const { ports, mainPort, webPort } = await setup(t);
  const first = { instanceId: "one", webPort };
  await ports.reconcile([first]);
  const healthy = { instanceId: "ok", webPort: await availablePort() };
  const blocked = { instanceId: "blocked", webPort: busy.port };

  await ports.reconcile([
    first,
    { instanceId: "two", webPort },
    { instanceId: "three", webPort },
    { instanceId: "main", webPort: mainPort },
    blocked,
    healthy,
  ]);
  for (const id of ["one", "two", "three"]) {
    assert.match(ports.errors.get(id)!, /multiple plugins/);
  }

  assert.match(ports.errors.get("main")!, /Main/);
  assert.match(ports.errors.get("blocked")!, /EADDRINUSE/);
  assert.equal(ports.errors.has("ok"), false);
  assert.equal((await send(healthy.webPort)).status, 200);
  await assert.rejects(send(webPort), { code: "ECONNREFUSED" });

  await busy.close();
  await ports.reconcile([first, blocked]);
  assert.equal(ports.errors.size, 0);
  assert.match((await send(busy.port)).body, /#plugin\/blocked"/);
  assert.match((await send(webPort)).body, /#plugin\/one"/);
  await assert.rejects(send(healthy.webPort), { code: "ECONNREFUSED" });
});

test("serializes reloads, reassigns ports and releases even incomplete HTTP connections", {
  timeout: 5000,
}, async (t) => {
  const { ports, webPort } = await setup(t);
  const first = { instanceId: "before", webPort };
  const next = { instanceId: "after", webPort };
  await Promise.all([ports.reconcile([first]), ports.reconcile([next])]);
  assert.match((await send(webPort)).body, /#plugin\/after"/);

  const socket = connect(webPort, LOOPBACK);
  t.after(() => {
    socket.destroy();
  });

  await once(socket, "connect");
  socket.write("GET / HTTP/1.1\r\n");
  const disconnected = once(socket, "close");
  await ports.reconcile([next]);
  assert.equal((await send(webPort, "/health")).status, 200);
  assert.equal(socket.destroyed, false);

  await Promise.all([ports.close(), ports.close(), disconnected]);
  await assert.rejects(send(webPort), { code: "ECONNREFUSED" });

  await ports.reconcile([first]);
  assert.match((await send(webPort)).body, /#plugin\/before"/);
  await ports.reconcile([{ instanceId: first.instanceId }]);
  await assert.rejects(send(webPort), { code: "ECONNREFUSED" });

  await Promise.all([ports.reconcile([next]), ports.close()]);
  const released = await reserve(webPort);
  await released.close();
});
