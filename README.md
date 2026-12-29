# PLAIOS dynamic host

The host composes the running agent, loads package-owned pages and serves Main. It is the `app-dynamic/` submodule of [PLAIOS](https://github.com/ChomasDev/plaios). Use the parent pnpm workspace when building from source.

## Start

From the workspace root, use `pnpm build` and `pnpm demo:main` for an isolated demonstration. The demo has no remote tokens. A local release can be prepared with `pnpm pack:main` and `pnpm stage:main`. Run its binary from the new profile with an explicit configuration.

```sh
./.agent-os/runtime/node_modules/.bin/plaios-app --config ./plaios.yaml --no-install
```

Registry-backed installations use `plaios start`. The host resolves the runtime folder next to the configuration file under `.agent-os/runtime`. If a configuration file is absent, it creates a minimal SQLite and Telegram starter. A workspace checkout also provides `examples/plaios.main.yaml` and `examples/plaios.full.yaml`. Read the parent’s `docs/how-to-run.md` before enabling channels.

The default URL is `http://127.0.0.1:3100/`. Main exposes private chat, settings, management bridges and logs. See [Main access](ADMIN-ACCESS.md) for loopback, trusted forwarding, Basic and bearer authentication, proxy origins and Desktop. The host evaluates `PLAIOS_ADMIN_TOKEN` and `PLAIOS_ADMIN_ORIGIN` in the process environment **before** it loads any plugin. Identity for private summaries and actions comes from `AGENT_OS_USER_ID`.

## Home, apps and Canvas

| Route | Purpose |
| --- | --- |
| `/#main` | The home: agents at work, what is left to the owner, news and the composer |
| `/#agent/<conversation>` | One agent, with its activity and log. `/#agent/<conversation>/<agent>` opens a sub-agent |
| `/#main/input%3Amissions` | One app inside PLAIOS |
| `/#components`, `/#store`, `/#settings` | The three parts of the settings: components, plugins and the system |
| `/#component/input%3Amissions` | Settings and an optional loopback listener for the instance |
| `/#cameras/<instance>/<name>` | The cameras of a Home Assistant instance, optionally filtered |
| `/#plugin/input%3Amissions` | One standalone page with the same authority as Main |
| `/#voce` | The home with the voice window open |
| `/#canvas` | Time-sensitive suggestions and the selected scene |
| `/#chat` | Web conversation, tool progress, plans and cards |
| `/#history` | Past conversations, written and spoken. A voice chat opens like the others and can go on in writing |

A component may declare a unique `webPort` **alongside** its `instanceId`. A listener on `127.0.0.1` embeds the existing standalone page or redirects to it. Its `/health` route checks the listener. It does not expose a second API. Main can assign, change or remove these ports at runtime. A conflict during an edit leaves the previous binding in place. The optional display receiver has its own protocol and credentials.

`GET /api/home` returns what the components put on the home. `POST /api/home/settle` ticks or answers an item. `GET /api/agents` lists the agents at work and the last 40 that finished since the host started. `GET /api/agents/item` reads one with its steps and `POST /api/agents/stop` stops it, or one of its sub-agents.

`GET /api/main` defaults to Italian. Pass `?locale=en` for the base labels. Main coalesces duplicate reads, uses six workers, caps each summary at 1.5 seconds and shows a fallback for invalid or slow contributors. A directory consumer receives a read-only summary view, never another component’s bridge. The host omits the caller and rejects recursive aggregation. Summaries, Canvas and management data have separate loading paths.

## Windows

**App** in the header, or ⌘K, lists the installed apps. An app opens in a window over the page. Drag it by its title, resize it from the corner, or use the arrow keys on the title and Shift with the arrows to resize. **Apri in una finestra** moves it into a real browser window. The sub-agents of a chat and the voice call work the same way and stay in front of the apps. Their content moves without starting again, so a call goes on. Closing the browser window brings it back to the page. Each window remembers its place. On a phone an app takes the whole page.

## Voce

The button in the corner opens the voice on every page. `/#voce` opens it with the home.

- With `@plaios/voice-live` configured it is a real conversation. The package exports `startCall` and the host draws the window. The voice can open and close apps next to it.
- Without it, the browser writes down one sentence. “Apri Creator Studio”, “Mostra le telecamere”, “Mostra la telecamera dell’ingresso”, “Ingrandisci”, “Riduci” and “Chiudi” act on the windows. Anything else goes to an agent. The browser may use a remote speech service.
- The cameras come from an enabled `@plaios/action-home-assistant` instance with `camera` in `entityDomains`. Visible images refresh every eight seconds.

The microphone needs localhost or HTTPS and the browser’s permission.

## Composition and failure handling

1. Read the configuration, check version conflicts, instance IDs and normalized storage namespaces. Install exact packages as needed unless `--no-install` is present. Package installation disables lifecycle scripts. Only install reviewed code.
2. Read each `agent-os.package.yaml`. Validate package roots, export targets, imports and dependency boundaries before loading runtime implementations. Resolve the matching React export and styles separately.
3. Build environment, database, events, memory, model, approval and discovery providers before consumers. A missing required service keeps the component inactive. A complement declared in `optional` may be absent. A paired output declares `required: [input]` and shares its matching active input within the same package.
4. Only the host registers capability implementations. Discovery indexes immutable descriptors. Component catalogs return scoped wrappers, and execution rechecks caller, cancellation, guest restrictions and approvals for every call. The same rules apply to nested tools and background jobs. Stale references are revoked on restart.
5. The host starts the conversation pipeline when memory, the orchestrator and the agent are available. Web chat is built in. Local direct answers, direct reads, normal generation and the economy tier all report usage. The host keeps guest turns out of owner context. A companion output does not compete with chat, voice or Telegram for the reply.
6. Serialize configuration changes, resolve dependencies and validate the new instances before starting input workers. Write the new YAML atomically. If a previously working component becomes unavailable, attempt to restore its package and the last working configuration. A failing new component with incomplete settings can stay visible for configuration. A failed rollback is reported. External side effects of plugin constructors and database changes cannot be rolled back by the host.
7. Main owns the HTTP server and attaches Vite in middleware mode. It drains HTTP connections, stops message processing and closes component instances before exit. Embedders may set `handleSignals: false` and must await `close()`. Optional `allowRequest` and `allowAction` callbacks can further restrict an embedded profile.

## Configuration and private values

Each interface owns its fields. A configured value has precedence, then the declared environment binding, then the manifest default. Required fields must resolve. The host supplies `cwd`, owner identity and declared service views. Reserved options cannot be set in YAML or the manifest. Each database consumer gets one scoped namespace and each environment consumer can read only its declared names.

The browser receives public configuration. A credential is write-only. Leaving a private field empty preserves the stored value. A replacement saved in YAML is plain text in a private file. Environment-backed credentials are preferable. Remove old overrides at the source. Never place tokens in links, diagnostics, tool output, event payloads, page data or example defaults.

## Bridge and plugin development

Implement `microfrontendData()` on the runtime instance for a private management page. The host also recognizes the legacy `webData()` method. Plain data is serialized. Only explicitly returned functions become callbacks bound to that instance. Check owner identity and validate arguments inside every management action. The host provides `onSaveConfig` only to full pages. UI components with no callback remain read-only.

Use the parent’s `developer-guide/guide/00-generator.md`, `37-boundaries.md` and `tooling/eslint-plaios/README.md`. Run `pnpm lint`, `pnpm typecheck` and `pnpm test` from the workspace. The module hooks and injected contracts enforce architectural boundaries for trusted packages. The shared process and browser origin are not a security sandbox for arbitrary third-party code.

## Media, transports and revocation

A paired output or action declares `required: [input]`. The host matches package, entry and implementation, optionally `config.inputInstance`. The input owns construction and its scoped dependencies. Only a declared send action registers its tool. Turning it off leaves replies intact. The host awaits enabled capability initialization before starting input listeners. Teardown closes a shared transport once.

For owner media use the [attachment and publication contracts](../developer-guide/guide/29-assets.md). An operator grant (`assetNamespace` on the component) assigns a collection. The runtime keeps publication and intermediate storage separate from chat uploads. Artifact URLs require the active instance and current owner. GET, HEAD and a single byte range share Main authentication and no-store headers. Asset jobs are bounded and revoked with the component. Ordinary catalog execution remains unavailable after a turn finishes.

Vite's optimized dependencies live under each profile's runtime. Use separate working directories, configuration and databases for separate owners. Review the [access rules](ADMIN-ACCESS.md) before placing Main behind a private proxy.
