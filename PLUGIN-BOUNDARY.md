# Plugin module boundaries

Use the interfaces supplied by the host to communicate with another plugin. For example,
an action that needs storage declares `required: [database]` in its manifest and accepts a
`Database` from `@plaios/core/domain` in its constructor options. The host scopes that view
to the instance. A direct import of the SQLite plugin fails when the host resolves it.

## What a plugin can import

- Its own files, self exports and local `#imports` mappings. Backend, web and stylesheet
  exports must point to files inside the package. A pnpm link to the package is valid.
  A link from an entry or a local import to a file outside that package is rejected.
- Node builtins and ordinary third-party libraries by package name. The resolved module
  must belong to the requested package. Direct paths into `node_modules` are rejected.
- Public exports of `@plaios/core`, `@plaios/microfrontend`, `@plaios/systems`,
  `@plaios/remote-client` and `@plaios/voice-profile`. The voice library exposes
  `@plaios/voice-profile/profile` and `@plaios/voice-profile/effect` as its two entry points.
  For external dependencies the host reserves the remaining `@plaios/*` packages,
  `@agent-os/*`, `plaios` and `agent-os-runtime`.

The host checks runtime, optional, peer and bundled dependencies, including npm and workspace
aliases. It checks installed package identities and looks for `agent-os.package.yaml` even
outside the PLAIOS scope. Tests can use concrete providers in `devDependencies`. Importing
those providers from a loaded plugin still fails. A local `#imports` alias must resolve
inside the importing package. Use a package name directly for shared libraries.

## What enforces each rule

| Layer | Checks |
| --- | --- |
| Workspace ESLint | Production source, manifests and package metadata. It checks explicit domain interfaces, constructor service types, imports and re-exports, concrete plugin lookups, identifiable management calls and private host paths. It also checks dynamic code evaluation, direct environment access and child process launches. |
| Installation and runtime registration | The installer inspects packages after adding them with install scripts disabled. The runtime inspects every configured package before composing components, including previously installed versions. Registration checks declared dependencies against other registered packages in either order. |
| Node and Vite resolution | Imports from a registered plugin are checked as they resolve, including late imports in Node. A computed import can fail lint even when its eventual destination would be valid at runtime. Type-only imports disappear during compilation and need the source checks. |
| Host service injection | The host validates reserved options, resolves required services and exposes scoped views. For example, discovery consumers receive a `CapabilityCatalog` as `capabilityDiscovery`. Only the host registers capabilities. |

For an ordinary plugin, declare `env` in `required` or `optional` to receive an environment
view. Its keys come from `environmentKeys` and `config[].env`. The host rejects
`PLAIOS_ADMIN_*` bindings and filters them from provider views. ESLint permits direct
`process.env` access only inside an implementation registered exclusively as `env`.
The Node process still has its environment. Pass child processes an explicit, minimal
`env` and check how third-party SDKs launch their own children.

For an output or action sharing a transport, declare `required: [input]` with the same
package entry and class as its input. List constructor services on the input. The host
reuses that live instance and requires `config.inputInstance` if several inputs match.
The host can also recognize older three-role manifests whose action omitted dependencies
and whose matching output already required the input.

The loader and workspace linter share the [reserved package policy](src/plugin-boundary/package-policy.ts).
Package identities in the reserved namespaces are checked even if the package is absent.
The source checks additionally reject imports from unlinted helper directories. The existing
bundled map viewer uses a reviewed file inventory checked when packing and staging.

## Host lifecycle

1. Use `assertPluginPackage(packageRoot, packageName)` to check a candidate without registering
   a loader. Validation does not execute the package.
2. Keep one `PluginBoundary` per runtime. Call `register(packageRoot, packageName)` for every
   configured package before importing the first entry. Repeated registration is safe.
3. Pass each selected export target to `resolvePluginEntry(packageRoot, target)` and use the
   returned absolute path for Node and Vite. Treat a missing optional stylesheet separately
   from a boundary violation. Violations throw `PluginBoundaryError` with code
   `ERR_PLAIOS_PLUGIN_BOUNDARY`.
4. Add `boundary.vitePlugin()` to the host's Vite plugins. It checks imports that pass through
   [Vite's module resolver](https://vite.dev/guide/api-plugin.html), including
   resolved aliases and `/@fs/` paths.
5. Keep the boundary active through shutdown so late imports are checked. Call `close()` on
   shutdown and failed startup. The same object can register a fresh set of packages on reload.

Node's [synchronous module hooks](https://nodejs.org/api/module.html#moduleregisterhooksoptions)
cover ESM and CommonJS. The host declares Node 22.15.0 or later. A hook is active in its
Node thread and filters by the importing file's registered package root. Other callers and third-party dependency code
keep their normal resolution. Closing a boundary removes only its own hook and registrations.

## Trust model

This is defense in depth for trusted plugins. It checks module resolution and leaves Node's
module caches intact. It provides no OS sandbox, filesystem or network isolation. It cannot
police arbitrary code execution, other processes, independent loaders, direct browser requests
or code already bundled into a dependency. Keep the source checks enabled and review packages
before installation.

Run `pnpm lint` and `pnpm test:lint` from the workspace root for the source checks and
their fixtures. Run `pnpm exec tsx --test test/plugin-boundary.test.ts` from `app-dynamic`
for the loader and Vite checks. Type checking is a separate step.
