# PLAIOS dynamic host

The host composes the running agent, loads package-owned pages and serves Main. It is the `app-dynamic/` submodule of [PLAIOS](https://github.com/ChomasDev/plaios). Use the parent pnpm workspace when building from source.

## Start

From the workspace root, use `pnpm build` and `pnpm demo:main` for an isolated demonstration. The demo has no remote tokens. A local release can be prepared with `pnpm pack:main` and `pnpm stage:main`. Run its binary from the new profile with an explicit configuration.

```sh
./.agent-os/runtime/node_modules/.bin/plaios-app --config ./plaios.yaml --no-install
```

Registry-backed installations use `plaios start`. The host resolves the runtime folder next to the configuration file under `.agent-os/runtime`. If a configuration file is absent, it creates a minimal SQLite and Telegram starter. A workspace checkout also provides `examples/plaios.main.yaml` and `examples/plaios.full.yaml`. Read the parent’s `docs/how-to-run.md` before enabling channels.

The default URL is `http://127.0.0.1:3100/`. Main exposes private chat, settings, management bridges and logs. See [Main access](ADMIN-ACCESS.md) for loopback, trusted forwarding, Basic and bearer authentication, proxy origins and Desktop. The host evaluates `PLAIOS_ADMIN_TOKEN` and `PLAIOS_ADMIN_ORIGIN` in the process environment **before** it loads any plugin. Identity for private summaries and actions comes from `AGENT_OS_USER_ID`.

## Main, standalone pages and Canvas

| Route | Purpose |
| --- | --- |
| `/#main` | Owner summaries, search, favorites, alerts and component navigation |
| `/#main/input%3Amissions` | One instance in Main |
| `/#component/input%3Amissions` | Settings and an optional loopback listener for the instance |
| `/#plugin/input%3Amissions` | One standalone page with the same authority as Main |
| `/#voce` | Voice and text launcher for installed plugin pages, camera snapshots and chat cards |
| `/#canvas` | Time-sensitive suggestions and the selected scene |
| `/#chat` | Web conversation, tool progress, plans and cards |

A component may declare a unique `webPort` **alongside** its `instanceId`. A listener on `127.0.0.1` embeds the existing standalone page or redirects to it. Its `/health` route checks the listener. It does not expose a second API. Main can assign, change or remove these ports at runtime. A conflict during an edit leaves the previous binding in place. The optional display receiver has its own protocol and credentials.

`GET /api/main` defaults to Italian. Pass `?locale=en` for the base labels. Main coalesces duplicate reads, uses six workers, caps each summary at 1.5 seconds and shows a fallback for invalid or slow contributors. A directory consumer receives a read-only summary view, never another component’s bridge. The host omits the caller and rejects recursive aggregation. Summaries, Canvas and management data have separate loading paths.

## Voce

Open **Voce** in Main, or visit [the local voice view](http://127.0.0.1:3100/#voce) on the default port. The compass lists installed pages. Type or dictate the name you see in Main, for example “Apri Creator Studio”. PLAIOS resolves each page by instance ID and loads it in a same-origin frame with Main’s session. Closing the frame or switching to another plugin unloads the page. Save edits in the plugin first. Opening the microphone, consulting a reply or resizing the page keeps the editor mounted.

- **Creator Studio** uses its existing database and the owner configured through `AGENT_OS_USER_ID`. A saved draft belongs to that owner.
- **“Mostra le telecamere”** reads the camera inventory from the enabled `@plaios/action-home-assistant` instance. Both `home-assistant.action` and `home-assistant.jev` expose this view. Configure `HOME_ASSISTANT_URL` and `HOME_ASSISTANT_TOKEN` through the plugin and include `camera` in `entityDomains`. The workspace example leaves Home Assistant disabled. Voce asks which instance to use if several are active. Visible images refresh every eight seconds. Select a camera or say “Mostra la telecamera dell’ingresso” to open a larger still, then “Torna alla griglia”.
- **“Ingrandisci”**, **“Riduci”** and **“Chiudi”** control the window. Press Ctrl+K or ⌘K to focus the composer. Free-form requests go to the current web chat and its configured agent, tools and approvals. Reopening a recent answer does not submit the request again.
- **Solo blob** uses a local level meter. **Parla e trascrivi** sends the final transcript as a command. The browser may use a remote speech service for transcription. The microphone requires a secure context such as localhost or HTTPS and the browser’s permission. Text input works independently.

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
