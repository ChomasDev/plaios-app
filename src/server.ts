import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { realpath } from "node:fs/promises";
import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createRequire } from "node:module";
import { isIP } from "node:net";
import { dirname, join, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import type { HomeAnswer } from "@plaios/core/domain";
import { createServer, type Plugin, type ViteDevServer } from "vite";

import { attachmentIssue, maxAttachments } from "./attachment-limits.js";
import { downloadHeaders } from "./download-headers.js";
import { sendArtifact } from "./artifact-response.js";
import { adminAccess } from "./admin-access.js";
import { ChatTurns, type ChatEvent } from "./chat-turns.js";
import { CHAT_NAMESPACE, ConversationStore, applyChatEvent } from "./conversation-store.js";
import { loadOrCreateConfig, requiredUrl, resolveConfigPath } from "./config.js";
import { HostLogs } from "./host-logs.js";
import { IMAGE_TYPES, UploadStore, agentInputFor } from "./uploads.js";
import { scheduleHostRestart, updateHostPackage } from "./host-settings.js";
import { installConfiguredPackages, installedPackageRoot } from "./installer.js";
import { packageRoot } from "./package-root.js";
import { DynamicRuntime } from "./runtime.js";
import { getStorePackage, listStorePackages } from "./store-catalog.js";
import type { ChatTurnDto, ConversationDto, InterfaceKind, ModelKind } from "./types.js";
import { INTERFACE_KINDS, MODEL_KINDS, isRecord } from "./types.js";
import { VoiceCalls, continuedCall, withCalls } from "./voice-calls.js";

export interface StartDynamicAppOptions {
  currentDirectory?: string;
  configPath?: string;
  registry?: string;
  host?: string;
  port?: number;
  install?: boolean;
  handleSignals?: boolean;
  /** Optional additional restrictions set by an embedding host, never by plugin manifests. */
  allowRequest?(request: IncomingMessage): boolean;
  allowAction?(instanceId: string, path: string): boolean;
}

export interface DynamicAppHandle {
  url: string;
  configPath: string;
  close(): Promise<void>;
}

export async function startDynamicApp(options: StartDynamicAppOptions = {}): Promise<DynamicAppHandle> {
  const logs = new HostLogs();
  const release = logs.capture();
  try {
    const server = await startServer(options, logs);
    let closing: Promise<void> | undefined;
    const handle = {
      ...server,
      close() {
        closing ??= server.close().finally(() => {
          release();
          if (options.handleSignals !== false) removeSignalHandlers(handle);
        });

        return closing;
      },
    };
    if (options.handleSignals !== false) installSignalHandlers(handle);

    return handle;
  } catch (error) {
    release();
    throw error;
  }
}

async function startServer(options: StartDynamicAppOptions, logs: HostLogs): Promise<DynamicAppHandle> {
  const projectRoot = resolve(options.currentDirectory ?? process.cwd());
  const configPath = resolveConfigPath(projectRoot, options.configPath);
  const loaded = await loadOrCreateConfig(configPath);
  const config = loaded.config;
  if (options.registry) config.registry = requiredUrl(options.registry, "registry");
  if (options.host) config.server.host = options.host;
  if (options.port) config.server.port = options.port;
  if (loaded.created) console.log(`[dynamic] created starter config ${configPath}`);

  // Main owns the listener and shutdown. A standalone Vite server handles SIGTERM itself.
  const listener = createHttpServer();
  const access = adminAccess({
    listener,
    ...config.server,
    token: process.env.PLAIOS_ADMIN_TOKEN,
    origin: process.env.PLAIOS_ADMIN_ORIGIN,
  });

  const runtimeRoot = join(dirname(configPath), ".agent-os", "runtime");
  if (options.install ?? true) {
    await installConfiguredPackages(runtimeRoot, config.registry, config.components);
  }
  const installed = new Set(config.components.map(({ package: name }) => installedPackageRoot(runtimeRoot, name)));
  const pluginRoots = await Promise.all([...installed].map((path) => realpath(path)));
  const runtime = new DynamicRuntime(projectRoot, runtimeRoot, configPath, config);
  const conversations = new ConversationStore(() => runtime.hostDatabase(CHAT_NAMESPACE));
  const calls = new VoiceCalls(() => runtime.hostDatabase(CHAT_NAMESPACE), (query) => runtime.recall(query));
  const uploads = new UploadStore(join(dirname(configPath), ".agent-os", "uploads"));
  await runtime.load();

  const webRoot = join(packageRoot, "web");
  const entries = new Set([join(webRoot, "index.html")]);

  // Scan approved panel entrypoints without mounting their bridges. A dependency discovered
  // at first open can otherwise cause Vite to reload Main and discard an unsaved draft.
  for (const { enabled, web, runtimeError } of runtime.snapshot().components) {
    if (enabled && !runtimeError && web?.moduleUrl.startsWith("/@fs/")) {
      entries.add(web.moduleUrl.slice("/@fs/".length));
    }
  }

  const vite = await createServer({
    root: webRoot,
    // A package can serve several profiles. Never share optimized plugin code or locks between them.
    cacheDir: join(runtimeRoot, "node_modules", ".vite"),
    configFile: false,
    envFile: false,
    envDir: false,
    appType: "spa",
    build: { rollupOptions: { input: [...entries] } },
    plugins: [
      access,
      runtime.pluginBoundary.vitePlugin(),
      react(),
      tailwindcss(),
      runtimeApi(runtime, logs, conversations, calls, uploads, options),
    ],
    resolve: { dedupe: ["react", "react-dom", "@plaios/microfrontend"] },
    optimizeDeps: { include: ["react", "react-dom", "react/jsx-runtime", "@plaios/microfrontend"] },
    server: {
      middlewareMode: true,
      hmr: { server: listener },
      host: config.server.host,
      port: config.server.port,
      strictPort: true,
      // Plugin modules are served through /@fs/, so keep databases and secrets out of reach. The first four are Vite's defaults.
      fs: {
        strict: true,
        allow: [packageRoot, join(runtimeRoot, "node_modules"), dependencyRoot(packageRoot), ...pluginRoots],
        deny: ["**/plaios.yaml", "**/agent-os.yaml", "**/.npmrc", ".env", ".env.*", "*.{crt,pem}", "**/.git/**", "**/.agent-os/data/**", "**/.agent-os/whatsapp/**", "**/.agent-os/voice-echo/**", "**/.agent-os/plugin-data/**", "**/.agent-os/artifacts/**", "**/.agent-os/uploads/**", "*.{sqlite,sqlite3,db}", "*.{sqlite,db}-{wal,shm,journal}"],
      },
    },
  }).catch(async (error: unknown) => {
    await runtime.close();
    throw error;
  });
  const { host, port } = config.server;
  const close = () => closeMain(listener, vite, runtime);

  try {
    listener.on("request", vite.middlewares);
    await once(listener.listen({ host, port, exclusive: true }), "listening");

    const address = listener.address();
    await runtime.startPortals(address && typeof address === "object" ? address.address : undefined);
  } catch (error) {
    await close();
    throw error;
  }

  const displayHost = host === "0.0.0.0" || host === "::" ? "localhost" : isIP(host) === 6 ? "[" + host + "]" : host;
  return { url: `http://${displayHost}:${port}`, configPath, close };
}

async function finishWebBuild(vite: ViteDevServer): Promise<void> {
  const optimizer = vite.environments.client?.depsOptimizer;

  if (!optimizer) return;

  // A scan schedules the bundle. Closing only the scanner can leave esbuild writing into a removed profile.
  await optimizer.scanProcessing;

  const pending = new Set(Object.values(optimizer.metadata.discovered).map((entry) => entry.processing));

  await Promise.allSettled(pending);
}

async function closeMain(listener: Server, vite: ViteDevServer, runtime: DynamicRuntime): Promise<void> {
  const drain = listener.listening
    ? new Promise<void>((done) => listener.close(() => done()))
    : Promise.resolve();
  let grace: NodeJS.Timeout | undefined;
  const deadline = new Promise<void>((done) => {
    grace = setTimeout(() => {
      listener.closeAllConnections();
      done();
    }, 5_000).unref();
  });

  try {
    await Promise.race([finishWebBuild(vite), deadline]);
    await Promise.all([drain, vite.close()]);
  } finally {
    clearTimeout(grace);
    await runtime.close();
  }
}

function runtimeApi(
  runtime: DynamicRuntime,
  logs: HostLogs,
  conversations: ConversationStore,
  calls: VoiceCalls,
  uploads: UploadStore,
  options: Pick<StartDynamicAppOptions, "allowRequest" | "allowAction">,
): Plugin {
  const chatTurns = new ChatTurns();
  let lastTurn = 0;

  // The owner pressed a button instead of writing: the turn starts here and every open page follows it.
  runtime.onContinued = (sessionId, question, work) => {
    // One answer can release several calls in the same millisecond.
    lastTurn = Math.max(Date.now(), lastTurn + 1);
    const turnId = String(lastTurn);

    chatTurns.start(turnId, async (emit) => {
      const { components } = await work((delta) => emit({ delta }), (step) => emit({ step }));
      emit({ done: true, components });
    });
    recordTurn(chatTurns, conversations, sessionId, { id: lastTurn, question, components: [], streaming: true }, turnId);
  };

  return {
    name: "agent-os-dynamic-runtime-api",
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const url = new URL(request.url ?? "/", "http://agent-os.local");
        if (!url.pathname.startsWith("/api/")) return next();
        try {
          if (options.allowRequest && options.allowRequest(request) !== true) {
            return json(response, 403, { error: "Operazione disattivata in questo ambiente." });
          }

          if (request.method === "GET" && url.pathname === "/api/health") {
            return json(response, 200, { status: "ok" });
          }
          if (request.method === "GET" && url.pathname === "/api/runtime") {
            return json(response, 200, runtime.snapshot());
          }
          if (request.method === "GET" && url.pathname === "/api/main") {
            return json(response, 200, await runtime.summaries(url.searchParams.get("locale") ?? "it"));
          }
          if (request.method === "GET" && url.pathname === "/api/home") {
            return json(response, 200, await runtime.homeItems(url.searchParams.get("locale") ?? "it"));
          }
          if (request.method === "GET" && url.pathname === "/api/home/overview") {
            return json(response, 200, await runtime.homeOverview(url.searchParams.get("locale") ?? "it"));
          }
          if (request.method === "POST" && url.pathname === "/api/home/settle") {
            const settled = await runtime.settleHomeItem(await bodyJson(request) as HomeAnswer);
            return json(response, 200, { settled });
          }
          if (request.method === "GET" && url.pathname === "/api/agents") {
            return json(response, 200, runtime.activity.snapshot());
          }
          if (request.method === "GET" && url.pathname === "/api/agents/item") {
            const agent = runtime.activity.detail(url.searchParams.get("id") ?? "");
            return agent ? json(response, 200, agent) : json(response, 404, { error: "Questo agente non è più in memoria." });
          }
          if (request.method === "POST" && url.pathname === "/api/agents/stop") {
            const body = await bodyJson(request) as { id?: unknown; agentId?: unknown };
            if (typeof body?.id !== "string" || (body.agentId !== undefined && typeof body.agentId !== "string")) {
              return json(response, 400, { error: "Richiesta non valida." });
            }

            return json(response, 200, { stopped: runtime.activity.stop(body.id, body.agentId) });
          }
          if (request.method === "GET" && url.pathname === "/api/canvas") {
            return json(response, 200, await runtime.canvasSuggestions());
          }
          if (request.method === "POST" && url.pathname === "/api/canvas/dismiss") {
            const body = await bodyJson(request) as { instanceId?: unknown; id?: unknown };
            if (typeof body?.instanceId !== "string" || typeof body.id !== "string" || Object.keys(body).length !== 2) {
              return json(response, 400, { error: "Invalid suggestion" });
            }

            const dismissed = await runtime.dismissCanvasSuggestion({ instanceId: body.instanceId, id: body.id });
            return json(response, 200, { dismissed });
          }
          if (request.method === "GET" && url.pathname === "/api/telemetry") {
            return json(response, 200, runtime.telemetry.snapshot());
          }
          if (request.method === "GET" && url.pathname === "/api/logs") {
            return json(response, 200, logs.list());
          }
          if (request.method === "POST" && url.pathname === "/api/settings/restart") {
            scheduleHostRestart();
            return json(response, 200, { restarting: true });
          }
          if (request.method === "POST" && url.pathname === "/api/components/restart") {
            const body = await bodyJson(request) as { instanceIds?: unknown };
            if (!Array.isArray(body.instanceIds) || !body.instanceIds.length || !body.instanceIds.every((id) => typeof id === "string")) {
              throw new Error("Invalid restart request");
            }
            return json(response, 200, await runtime.restartComponents(body.instanceIds as string[]));
          }
          if (request.method === "POST" && url.pathname === "/api/runtime/reload") {
            return json(response, 200, await runtime.reload());
          }
          if (request.method === "GET" && url.pathname === "/api/store") {
            return json(response, 200, await listStorePackages(runtime.snapshot()));
          }
          if (request.method === "GET" && url.pathname === "/api/store/package") {
            const name = url.searchParams.get("name");
            if (!name) throw new Error("Invalid Store package request");
            return json(response, 200, await getStorePackage(runtime.snapshot(), name));
          }
          if (request.method === "POST" && url.pathname === "/api/store/install") {
            const body = await bodyJson(request) as { packageName?: unknown; version?: unknown };
            if (typeof body.packageName !== "string" || (body.version !== undefined && typeof body.version !== "string")) {
              throw new Error("Invalid Store install request");
            }
            return json(response, 200, await runtime.installPackage(body.packageName, body.version));
          }
          if (request.method === "POST" && url.pathname === "/api/store/uninstall") {
            const body = await bodyJson(request) as { packageName?: unknown };
            if (typeof body.packageName !== "string") throw new Error("Invalid Store uninstall request");
            return json(response, 200, await runtime.uninstallPackage(body.packageName));
          }
          if (request.method === "POST" && url.pathname === "/api/store/update") {
            const body = await bodyJson(request) as { packageName?: unknown; version?: unknown };
            if (typeof body.packageName !== "string" || (body.version !== undefined && typeof body.version !== "string")) {
              throw new Error("Invalid Store update request");
            }
            const snapshot = await runtime.updatePackage(body.packageName, body.version);
            scheduleHostRestart();
            return json(response, 200, { ...snapshot, restarting: true });
          }
          if (["GET", "HEAD"].includes(request.method ?? "") && url.pathname.startsWith("/api/artifacts/")) {
            const match = /^\/api\/artifacts\/([a-f0-9]{64})\/([a-f0-9-]{36})$/.exec(url.pathname);
            const artifact = match && await runtime.downloadArtifact(match[1]!, match[2]!);
            if (!artifact) return json(response, 404, { error: "Artifact not found" });

            return sendArtifact(request, response, artifact);
          }
          if (request.method === "POST" && url.pathname === "/api/uploads") {
            const name = decodeURIComponent(String(request.headers["x-file-name"] ?? "file"));
            return json(response, 200, await uploads.save(request, name, String(request.headers["content-type"] ?? "")));
          }
          if (request.method === "GET" && url.pathname === "/api/uploads/file") {
            const upload = await uploads.get(url.searchParams.get("id") ?? "");
            if (!upload) return json(response, 404, { error: "Unknown file" });
            // Only images render inline; anything else downloads, so an uploaded page can never run in this origin.
            const inline = IMAGE_TYPES.has(upload.attachment.mediaType);
            const { name, mediaType, size } = upload.attachment;
            downloadHeaders(response, name, inline ? mediaType : "application/octet-stream", inline);
            response.setHeader("content-length", size);
            await pipeline(uploads.open(upload), response).catch(() => response.destroy());
            return;
          }
          if (request.method === "POST" && url.pathname === "/api/chat") {
            const body = await bodyJson(request) as { text?: unknown; sessionId?: unknown; turnId?: unknown; attachments?: unknown };
            const references = body.attachments ?? [];
            if (!Array.isArray(references) || references.length > maxAttachments || new Set(references).size !== references.length) {
              throw new Error("Invalid attachment list");
            }

            // Preserve order and refuse the entire turn rather than silently re-numbering the user's references.
            const files = await Promise.all(references.map(async (id) => {
              const file = typeof id === "string" && await uploads.get(id);
              if (!file) throw new Error("Attachment unavailable");

              return file;
            }));
            const issue = attachmentIssue(files.map(({ attachment }) => attachment));
            if (issue) throw new Error(issue);
            if (typeof body.text !== "string" || (!body.text.trim() && files.length === 0) || typeof body.sessionId !== "string" || !/^[\w-]{1,100}$/.test(body.sessionId)) throw new Error("Invalid chat request");
            const text = body.text.trim();
            const sessionId = body.sessionId;
            const turnId = typeof body.turnId === "string" && body.turnId ? body.turnId : randomUUID();
            const { images, note } = await agentInputFor(files);
            const attachments = files.map(({ attachment }) => attachment);
            // The turn keeps running if the page goes away; GET /api/chat/turn follows it again.
            chatTurns.start(turnId, async (emit) => {
              const result = await runtime.chat(`${text || "See the attached files."}${note}`, sessionId, (delta) => emit({ delta }), (step) => emit({ step }), {
                attachments: images,
                device: webDevice(request),
                // History and routing keep the words, not the inlined file contents.
                ...(note ? { originalText: `${text}${text ? " " : ""}[attached: ${attachments.map(({ name }) => name).join(", ")}]` } : {}),
              });
              emit({ done: true, components: result.components });
            });
            recordTurn(chatTurns, conversations, sessionId, { id: Number(turnId) || Date.now(), question: text, ...(attachments.length ? { attachments } : {}), components: [], streaming: true }, turnId);
            return followTurn(chatTurns, turnId, response);
          }
          if (request.method === "GET" && url.pathname === "/api/conversations") {
            const spoken = calls.list().catch((error: unknown) => {
              console.warn("[dynamic] Voice chats not listed:", error instanceof Error ? error.message : error);

              return [];
            });

            return json(response, 200, withCalls(await conversations.list(), await spoken));
          }
          if (request.method === "GET" && url.pathname === "/api/conversations/questions") {
            return json(response, 200, await conversations.questions());
          }
          if (request.method === "GET" && url.pathname === "/api/conversations/item") {
            const id = url.searchParams.get("id") ?? "";
            const conversation = continuedCall(await calls.get(id), await conversations.get(id));
            return conversation ? json(response, 200, conversation) : json(response, 404, { error: "Unknown conversation" });
          }
          if (request.method === "POST" && url.pathname === "/api/conversations/visit") {
            const body = await bodyJson(request) as { id?: unknown };
            if (typeof body.id !== "string") throw new Error("Invalid visit request");
            await conversations.visit(body.id);
            return json(response, 200, { ok: true });
          }
          if (request.method === "POST" && url.pathname === "/api/conversations/import") {
            const body = await bodyJson(request) as { conversations?: unknown };
            if (!Array.isArray(body.conversations)) throw new Error("Invalid import request");
            return json(response, 200, { imported: await conversations.import(body.conversations as ConversationDto[]) });
          }
          if (request.method === "GET" && url.pathname === "/api/chat/turn") {
            const turnId = url.searchParams.get("id") ?? "";
            if (!followTurn(chatTurns, turnId, response)) return json(response, 404, { error: "Unknown chat turn" });
            return;
          }
          const portMatch = /^\/api\/components\/([^/]+)\/web-port$/.exec(url.pathname);
          if (request.method === "PUT" && portMatch) {
            const body = await bodyJson(request);
            if (!isRecord(body) || (body.webPort !== null && typeof body.webPort !== "number")) {
              return json(response, 400, { error: "Indica una porta o usa null per disattivarla." });
            }

            return json(response, 200, await runtime.setWebPort(decodeURIComponent(portMatch[1]!), body.webPort));
          }
          const descriptorMatch = /^\/api\/components\/([^/]+)\/descriptor$/.exec(url.pathname);
          if (request.method === "GET" && descriptorMatch) {
            const id = decodeURIComponent(descriptorMatch[1]!);
            const component = runtime.snapshot().components.find((item) => item.instanceId === id);
            if (!component) return json(response, 404, { error: "Unknown component" });

            return json(response, 200, component);
          }
          const dataMatch = /^\/api\/components\/([^/]+)\/data$/.exec(url.pathname);
          if (request.method === "GET" && dataMatch) {
            return json(response, 200, await runtime.bridgeData(decodeURIComponent(dataMatch[1]!)));
          }
          const actionMatch = /^\/api\/components\/([^/]+)\/action$/.exec(url.pathname);
          if (request.method === "POST" && actionMatch) {
            const body = await bodyJson(request) as { path?: unknown; args?: unknown };
            if (typeof body.path !== "string" || !Array.isArray(body.args)) throw new Error("Invalid component action request");
            const id = decodeURIComponent(actionMatch[1]!);
            if (options.allowAction && options.allowAction(id, body.path) !== true) {
              return json(response, 403, { error: "Azione disattivata in questo ambiente." });
            }

            return json(response, 200, await runtime.callAction(id, body.path, body.args));
          }
          if (request.method === "PUT" && url.pathname === "/api/configuration") {
            const body = await bodyJson(request) as { instanceId?: unknown; config?: unknown };
            if (typeof body.instanceId !== "string" || !isRecord(body.config)) throw new Error("Invalid configuration request");
            return json(response, 200, await runtime.updateConfig(body.instanceId, body.config));
          }
          if (request.method === "GET" && url.pathname === "/api/settings") {
            return json(response, 200, await runtime.hostSettings());
          }
          if (request.method === "PUT" && url.pathname === "/api/settings") {
            const body = await bodyJson(request) as { registry?: unknown };
            if (typeof body.registry !== "string") throw new Error("Invalid settings request");
            return json(response, 200, await runtime.updateRegistry(body.registry));
          }
          if (request.method === "POST" && url.pathname === "/api/settings/update") {
            const body = await bodyJson(request) as { version?: unknown };
            if (body.version !== undefined && typeof body.version !== "string") throw new Error("Invalid update request");
            const result = await updateHostPackage({
              projectRoot: runtime.projectRoot,
              registry: runtime.snapshot().registry,
              version: body.version,
            });
            scheduleHostRestart();
            return json(response, 200, result);
          }
          if (request.method === "POST" && url.pathname === "/api/settings/swap") {
            const body = await bodyJson(request) as { kind?: unknown; packageName?: unknown; version?: unknown };
            if (typeof body.kind !== "string" || !INTERFACE_KINDS.includes(body.kind as InterfaceKind)) {
              throw new Error("Invalid swap kind");
            }
            if (typeof body.packageName !== "string" || (body.version !== undefined && typeof body.version !== "string")) {
              throw new Error("Invalid swap request");
            }
            const snapshot = await runtime.swapKind(body.kind as InterfaceKind, body.packageName, body.version);
            return json(response, 200, { ...snapshot, kind: body.kind, packageName: body.packageName, version: body.version ?? "latest" });
          }
          if (request.method === "POST" && url.pathname === "/api/settings/active") {
            const body = await bodyJson(request) as { kind?: unknown; instanceId?: unknown };
            if (!MODEL_KINDS.includes(body.kind as ModelKind) || typeof body.instanceId !== "string") throw new Error("Invalid active model request");
            return json(response, 200, await runtime.setActiveModel(body.kind as ModelKind, body.instanceId));
          }
          if (request.method === "POST" && url.pathname === "/api/settings/component") {
            const body = await bodyJson(request) as { instanceId?: unknown; enabled?: unknown };
            if (typeof body.instanceId !== "string" || typeof body.enabled !== "boolean") {
              throw new Error("Invalid component toggle request");
            }
            return json(response, 200, await runtime.setComponentEnabled(body.instanceId, body.enabled));
          }
          if (request.method === "DELETE" && url.pathname === "/api/settings/component") {
            const body = await bodyJson(request) as { instanceId?: unknown };
            if (typeof body.instanceId !== "string") throw new Error("Invalid component remove request");
            return json(response, 200, await runtime.removeComponent(body.instanceId));
          }
          return json(response, 404, { error: "Not found" });
        } catch (error) {
          return json(response, 400, { error: error instanceof Error ? error.message : String(error) });
        }
      });
    },
  };
}

/** Saves the turn as it starts, whenever a step settles, and when it ends, so every browser sees it and a crash loses little. */
function recordTurn(chatTurns: ChatTurns, conversations: ConversationStore, conversationId: string, initial: ChatTurnDto, turnId: string): void {
  let turn = initial;
  const save = () => void conversations.saveTurn(conversationId, turn).catch((error: unknown) => console.warn("[dynamic] Could not save conversation:", error instanceof Error ? error.message : error));
  save();
  chatTurns.follow(turnId, (event) => {
    turn = applyChatEvent(turn, event);
    const step = event.step as { status?: string } | undefined;
    if (event.done || event.error || (step && step.status !== "running")) save();
  });
}

/** Newline-delimited JSON: {step} and {delta} while the agent works, then {done, components} or {error}. */
function followTurn(chatTurns: ChatTurns, turnId: string, response: ServerResponse): boolean {
  let unsubscribe: (() => void) | undefined;
  const send = (event: ChatEvent) => {
    if (!response.headersSent) {
      response.statusCode = 200;
      response.setHeader("content-type", "application/x-ndjson; charset=utf-8");
      response.setHeader("cache-control", "no-store");
    }
    response.write(`${JSON.stringify(event)}\n`);
    if (event.done || event.error) { unsubscribe?.(); response.end(); }
  };
  unsubscribe = chatTurns.follow(turnId, send);
  if (!unsubscribe) return false;
  if (response.writableEnded) unsubscribe();
  else response.on("close", unsubscribe);
  return true;
}

/** Authenticated UI hint for display routing only. It never authenticates the user. */
function webDevice(request: IncomingMessage): string | undefined {
  const agent = request.headers["user-agent"] ?? "";
  if (request.headers["x-plaios-client"] === "mac") return "mac";
  if (/iPad|iPhone|Mobile/i.test(agent)) return "mobile";
  if (/Macintosh/i.test(agent)) return "mac";

  return;
}

function bodyJson(request: IncomingMessage): Promise<unknown> {
  return new Promise((resolveBody, reject) => {
    let source = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      if (source.length > 1_000_000) return;
      source += chunk;
      if (source.length > 1_000_000) reject(new Error("Request body is too large"));
    });
    request.on("end", () => {
      if (source.length > 1_000_000) return;
      try { resolveBody(source ? JSON.parse(source) : {}); } catch { reject(new Error("Request body must be JSON")); }
    });
    request.on("error", reject);
  });
}

function json(response: { statusCode: number; setHeader(name: string, value: string): void; end(value: string): void }, status: number, value: unknown): void {
  response.statusCode = status;
  response.setHeader("content-type", "application/json; charset=utf-8");
  response.setHeader("cache-control", "no-store");
  response.end(JSON.stringify(value) ?? "null");
}

const runningServers = new Set<DynamicAppHandle>();

function shutdown(): void {
  void Promise.allSettled([...runningServers].map((server) => server.close()))
    .then((results) => process.exit(results.some((result) => result.status === "rejected") ? 1 : 0));
}

function installSignalHandlers(handle: DynamicAppHandle): void {
  if (!runningServers.size) {
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  }

  runningServers.add(handle);
}

function removeSignalHandlers(handle: DynamicAppHandle): void {
  runningServers.delete(handle);
  if (runningServers.size) return;

  process.removeListener("SIGINT", shutdown);
  process.removeListener("SIGTERM", shutdown);
}

/**
 * The node_modules folder the web UI's own dependencies (fonts, React) resolve from: the workspace
 * store in a repo checkout, the npx cache otherwise. Both sit outside packageRoot.
 */
function dependencyRoot(packageRoot: string): string {
  const resolved = createRequire(join(packageRoot, "package.json")).resolve("@fontsource-variable/noto-sans/package.json");
  const index = resolved.indexOf(`${sep}node_modules${sep}`);
  return index === -1 ? dirname(resolved) : resolved.slice(0, index + `${sep}node_modules`.length);
}
