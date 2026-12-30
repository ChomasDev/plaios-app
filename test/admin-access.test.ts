import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { request, type IncomingMessage, type RequestOptions } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import test, { type TestContext } from "node:test";
import { createServer } from "vite";
import { adminAccess } from "../src/admin-access.js";

const local = "127.0.0.1";
const token = randomBytes(32).toString("base64url");
const bearer = `Bearer ${token}`;
const basic = `Basic ${Buffer.from("plaios:" + token).toString("base64")}`;

async function app(t: TestContext, options: { token?: string; origin?: string } = {}, peer?: string) {
  const root = await mkdtemp(join(tmpdir(), "plaios-access-"));
  await writeFile(join(root, "index.html"), "<h1>Private UI</h1>");
  await writeFile(join(root, "client.js"), 'console.log("Private module");');
  let calls = 0;

  const server = await createServer({
    root,
    configFile: false,
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true },
    server: { host: local, port: 0, watch: null, cors: true, allowedHosts: true },
    plugins: [
      adminAccess({ host: local, port: 0, ...options }),
      {
        name: "test-api",
        configureServer(vite) {
          vite.middlewares.use("/api", (_request, response) => {
            calls++;
            response.end("Private control plane");
          });
        },
      },
    ],
  });
  t.after(async () => {
    await server.close();
    await rm(root, { recursive: true, force: true });
  });

  // Vite's normal listen(0) falls back to its default port. Ask Node for an ephemeral one.
  const http = server.httpServer!;

  if (peer) {
    http.prependListener("request", (request) => {
      Object.defineProperty(request.socket, "remoteAddress", { value: peer });
    });
  }

  const listening = once(http, "listening");
  http.listen(0, local);
  await listening;
  const port = (http.address() as AddressInfo).port;
  const host = `${local}:${port}`;

  async function send(path: string, options: RequestOptions = {}) {
    const client = request({ host: local, port, path, agent: false, ...options });
    const [response] = await once(client.end(), "response") as [IncomingMessage];

    return {
      status: response.statusCode!,
      headers: response.headers,
      body: await text(response),
    };
  }

  return { port, host, origin: `http://${host}`, send, calls: () => calls };
}

test("permits local management, native desktop JSON requests and same-origin assets", async (t) => {
  const { send, port, origin } = await app(t);
  const main = await send("/");
  assert.equal(main.status, 200);
  assert.match(main.body, /Private UI/);
  assert.match(String(main.headers["content-security-policy"]), /frame-ancestors/);
  assert.equal(main.headers["access-control-allow-origin"], undefined);

  for (const host of [local, "localhost", "[::1]"]) {
    const authority = `${host}:${port}`;
    const response = await send("/api/runtime", {
      headers: { Host: authority, Referer: `http://${authority}/?embed`, "Sec-Fetch-Site": "same-origin" },
    });
    assert.equal(response.status, 200);
  }

  const desktop = await send("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Sec-Fetch-Mode": "cors" },
  });
  assert.equal(desktop.status, 200);
  assert.equal((await send("/api/runtime/reload", { method: "POST", headers: { Origin: origin } })).status, 200);
  assert.equal((await send("/client.js", { headers: { Origin: origin } })).status, 200);
});

test("a local Host header alone cannot turn a network peer into a loopback client", async (t) => {
  const external = await app(t, {}, "192.0.2.1");
  assert.equal((await external.send("/api/runtime")).status, 403);
  assert.equal((await external.send("/", { headers: { "X-Forwarded-For": local } })).status, 403);
  assert.equal(external.calls(), 0);

  const mapped = await app(t, {}, "::ffff:127.0.0.1");
  assert.equal((await mapped.send("/api/runtime")).status, 200);
});

test("rejects foreign authorities, conflicting headers and requests from other sites before the API", async (t) => {
  const { host, origin, send, calls } = await app(t);
  const foreign = "https://elsewhere.invalid";
  const forwarded = { "X-Forwarded-Host": host, "X-Forwarded-For": local, "X-Forwarded-Proto": "https" };

  for (const headers of [
    { Host: "private.invalid", ...forwarded },
    { Host: `${local}:1` },
    { Host: `${host}@elsewhere.invalid` },
    { Host: "127.0.0.2:1" },
    { Host: "localhost.other.invalid:80" },
    { Origin: "null" },
    { Origin: foreign },
    { Origin: origin + ".other.invalid" },
    { Origin: origin.replace("http:", "https:") },
    { Origin: origin.replace(local, "localhost") },
    { Origin: origin, Referer: foreign },
    { Referer: "file:///local.html" },
    { "Content-Type": "application/x-www-form-urlencoded" },
    { "Content-Type": "text/plain" },
    { "Content-Type": "multipart/form-data; boundary=form" },
    { "Sec-Fetch-Mode": "navigate" },
    { "Sec-Fetch-Site": "cross-site" },
    { "Sec-Fetch-Site": "same-site" },
    { Forwarded: "for=127.0.0.1" },
    ["Host", host, "Host", "other.invalid"],
    ["Host", host, "Origin", origin, "Origin", foreign],
  ]) {
    const denied = await send("/api/runtime/reload", { method: "POST", headers });
    assert.ok(denied.status === 403 || denied.status === 400, JSON.stringify(headers));
    assert.equal(denied.headers["access-control-allow-origin"], undefined);
    assert.doesNotMatch(denied.body, /Private/);
  }

  for (const path of ["/", "/api/health", "/api/logs", "/client.js", "/@vite/client"]) {
    const denied = await send(path, { headers: { Origin: foreign } });
    assert.equal(denied.status, 403);
    assert.equal(denied.headers["access-control-allow-origin"], undefined);
  }

  const preflight = await send("/api/chat", {
    method: "OPTIONS",
    headers: { Origin: foreign, "Access-Control-Request-Method": "POST" },
  });
  assert.equal(preflight.status, 403);
  assert.equal(preflight.headers["access-control-allow-origin"], undefined);
  assert.equal(calls(), 0);
});

test("limits the plugin frame and desktop exceptions to navigation of the shell", async (t) => {
  const { send } = await app(t);
  const frame = {
    "Sec-Fetch-Site": "same-site",
    "Sec-Fetch-Mode": "navigate",
    "Sec-Fetch-Dest": "iframe",
  };
  const page = await send("/", { headers: frame });
  assert.equal(page.status, 200);
  assert.match(String(page.headers["content-security-policy"]), /http:\/\/127\.0\.0\.1:\*/);
  assert.equal((await send("/", { headers: { ...frame, Referer: "https://elsewhere.invalid" } })).status, 403);
  assert.equal((await send("/api/runtime", { headers: frame })).status, 403);
  assert.equal((await send("/", { method: "POST", headers: frame })).status, 403);

  const native = { ...frame, "Sec-Fetch-Dest": "document", "Sec-Fetch-Site": "cross-site", Referer: "file:///renderer/index.html" };
  assert.equal((await send("/?embed", { headers: native })).status, 200);
  assert.equal((await send("/api/logs", { headers: native })).status, 403);
  assert.equal((await send("/?embed", { headers: { ...native, Origin: "null" } })).status, 403);
});

test("an explicit token protects every resource and accepts only one exact credential", async (t) => {
  const { send, calls, host } = await app(t, { token });

  for (const path of ["/", "/?embed", "/api/runtime", "/api/logs", "/client.js", "/@vite/client", `/api/chat?token=${token}`]) {
    const denied = await send(path);
    assert.equal(denied.status, 401);
    assert.match(denied.headers["www-authenticate"]!, /^Basic /);
    assert.equal(denied.headers["cache-control"], "no-store");
    assert.ok(!denied.body.includes(token));
  }

  for (const authorization of [
    "Bearer wrong", `${bearer}x`, `${bearer},${bearer}`, `Bearer  ${token}`,
    basic + "=", `Basic ${Buffer.from("someone:" + token).toString("base64")}`,
  ]) {
    assert.equal((await send("/api/runtime", { headers: { Authorization: authorization } })).status, 401);
  }

  const duplicate = await send("/api/runtime", {
    headers: ["Host", host, "Authorization", bearer, "Authorization", basic],
  });
  assert.ok([400, 401].includes(duplicate.status));
  assert.equal(calls(), 0);

  for (const auth of [basic, bearer]) {
    const data = await send("/api/runtime", { headers: { Authorization: auth } });
    assert.equal(data.status, 200);
    assert.equal(data.headers["cache-control"], "no-store");
    const asset = await send("/client.js", { headers: { Authorization: auth } });
    assert.equal(asset.status, 200);
    assert.equal(asset.headers["cache-control"], "no-cache");
    assert.match(String(asset.headers.vary), /Authorization/);

    const again = await send("/client.js", {
      headers: { Authorization: auth, "If-None-Match": asset.headers.etag },
    });
    assert.equal(again.status, 304);
    assert.equal(again.headers["cache-control"], undefined);
  }

  const crossSite = await send("/api/restart", {
    method: "POST",
    headers: { Authorization: basic, Origin: "https://elsewhere.invalid" },
  });
  assert.equal(crossSite.status, 403);
  assert.equal(calls(), 2);
});

test("a private proxy needs its exact HTTPS authority, a matching browser origin and the token", async (t) => {
  const origin = "https://main.private.invalid:8443";
  const { send, calls } = await app(t, { token, origin });
  const headers = { Host: new URL(origin).host, Origin: origin, Authorization: bearer };
  const response = await send("/api/chat", { method: "POST", headers });
  assert.equal(response.status, 200);
  assert.doesNotMatch(String(response.headers["content-security-policy"]), /localhost/);

  for (const change of [
    { Origin: origin.replace("https:", "http:") },
    { Origin: origin.replace(":8443", "") },
    { Host: "other.private.invalid:8443", "X-Forwarded-Host": headers.Host },
    { Origin: "https://other.invalid", Forwarded: "proto=https;host=" + headers.Host },
  ]) {
    const denied = await send("/api/chat", { method: "POST", headers: { ...headers, ...change } });
    assert.ok(denied.status === 403 || denied.status === 400);
  }

  assert.equal((await send("/", { headers: { Host: headers.Host } })).status, 401);
  assert.equal(calls(), 1);
});

test("invalid security configuration fails closed during startup", () => {
  const options = { host: local, port: 3100 };
  assert.throws(() => adminAccess({ ...options, token: "" }), /TOKEN/);
  assert.throws(() => adminAccess({ ...options, token: "two words" }), /TOKEN/);
  assert.throws(() => adminAccess({ ...options, origin: "https://main.private.invalid" }), /TOKEN/);

  for (const origin of ["*", "http://host", "https://host/path", "https://u@host", "https://host?q=x", "https://host#hash"]) {
    assert.throws(() => adminAccess({ ...options, token, origin }), /ORIGIN/);
  }
});

function upgrade(port: number, headers: Record<string, string>, path = "/"): Promise<number> {
  return new Promise((resolve, reject) => {
    const client = request({
      host: local,
      port,
      path,
      agent: false,
      headers: {
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Protocol": "vite-ping",
        "Sec-WebSocket-Version": "13",
        "Sec-WebSocket-Key": randomBytes(16).toString("base64"),
        ...headers,
      },
    });
    client.setTimeout(2_000, () => client.destroy(new Error("WebSocket handshake timeout")));
    client.once("upgrade", (response, socket) => {
      socket.destroy();
      resolve(response.statusCode!);
    });
    client.once("response", (response) => {
      response.resume();
      resolve(response.statusCode!);
    });
    client.once("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "ECONNRESET") resolve(0);
      else reject(error);
    });
    client.end();
  });
}

test("guards Vite socket upgrades before its WebSocket listener runs", async (t) => {
  const { port, origin } = await app(t, { token });
  assert.equal(await upgrade(port, { Origin: origin, Authorization: basic }), 101);
  assert.notEqual(await upgrade(port, { Origin: origin }, `/?token=${token}`), 101);
  assert.notEqual(await upgrade(port, { Authorization: basic }), 101);
  assert.notEqual(await upgrade(port, { Origin: "https://elsewhere.invalid", Authorization: bearer }), 101);
  assert.notEqual(await upgrade(port, { Origin: origin, Host: "elsewhere.invalid", Authorization: bearer }), 101);
});
