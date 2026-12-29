import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import test, { type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";

import {
  assertPluginPackage,
  PluginBoundary,
  PluginBoundaryError,
  resolvePluginEntry,
} from "../src/plugin-boundary.js";

const blocked = { code: "ERR_PLAIOS_PLUGIN_BOUNDARY" };
const name = "@plaios/fixture";
const require = createRequire(import.meta.url);

function write(file: string, value: string | Record<string, unknown>) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
}

function link(target: string, file: string) {
  mkdirSync(dirname(file), { recursive: true });
  symlinkSync(target, file);
}

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "plaios-boundary-")));
  const plugin = join(root, "fixture");
  const modules = join(root, "node_modules");
  const boundary = new PluginBoundary();
  mkdirSync(plugin);

  t.after(() => {
    boundary.close();
    rmSync(root, { recursive: true, force: true });
  });

  return { root, plugin, modules, boundary };
}

test("backend, web and CSS exports stay inside the real root of a linked package", (t) => {
  const { root, plugin, modules } = fixture(t);
  const installed = join(modules, name);
  const sibling = join(root, "fixture-other");
  link(plugin, installed);
  link(sibling, join(plugin, "escape"));

  for (const entry of ["index.js", "web/view.js", "web/styles.css"]) {
    write(join(plugin, entry), "");
    write(join(sibling, entry), "");
    assert.equal(resolvePluginEntry(installed, "./" + entry), join(plugin, entry));
    assert.throws(() => resolvePluginEntry(installed, "./escape/" + entry), blocked);
    assert.throws(() => resolvePluginEntry(installed, "./../fixture-other/" + entry), blocked);
  }

  link(join(sibling, "index.js"), join(plugin, "linked.js"));

  for (const entry of ["./linked.js", "./web", "./node_modules/dep", "./%2e%2e/out", "/index.js", "file:///x"]) {
    assert.throws(() => resolvePluginEntry(installed, entry), PluginBoundaryError);
  }

  assert.throws(() => resolvePluginEntry(installed, "./missing.css"), { code: "ENOENT" });
});

test("runtime dependencies, npm aliases and conditional imports cannot name other plugins or the host", (t) => {
  const { plugin } = fixture(t);
  const file = join(plugin, "package.json");
  const other = "@plaios/another-plugin";
  const forbidden = [
    { dependencies: { [other]: "1" } },
    { optionalDependencies: { "@plaios/app-dynamic": "*" } },
    { peerDependencies: { plaios: "*" } },
    { bundledDependencies: [other] },
    { bundleDependencies: ["@plaios/package-manager"] },
    { dependencies: { alias: "npm:@plaios/another-plugin@^1" } },
    { dependencies: { alias: "workspace:@plaios/another-plugin@*" } },
    { imports: { "#alias": { node: ["@plaios/another-plugin/private"] } } },
    { imports: { "#cli": "plaios/cli" } },
    { main: "../another-plugin/index.js" },
    { exports: { "./web/*": { browser: "./../another-plugin/*.js" } } },
    { dependencies: { alias: "file:../outside-even-if-missing" } },
  ];

  for (const metadata of forbidden) {
    write(file, metadata);
    assert.throws(() => assertPluginPackage(plugin, name), blocked, JSON.stringify(metadata));
  }

  write(file, {
    devDependencies: { [other]: "*" },
    peerDependencies: { "missing-optional-library": "*" },
    dependencies: { "@plaios/core": "workspace:*" },
    imports: { "#vendor/*": "./vendor/*.js" },
  });
  assert.doesNotThrow(() => assertPluginPackage(plugin, name));
});

test("installed third-party plugins and hidden package identities are rejected before execution", (t) => {
  const { plugin, modules, root, boundary } = fixture(t);
  const other = join(root, "sibling");
  write(join(other, "agent-os.package.yaml"), "schemaVersion: 1");
  write(join(other, "package.json"), { name: "@community/other", exports: "./index.js" });
  link(other, join(modules, "innocent"));
  write(join(modules, "disguised", "package.json"), { name: "@plaios/app-dynamic" });
  write(join(plugin, "vendor", "agent-os.package.yaml"), "schemaVersion: 1");

  for (const dependencies of [
    { innocent: "^1" },
    { disguised: "^1" },
    { alias: "file:../sibling" },
    { alias: "link:../sibling" },
    { alias: "file:./vendor" },
    { alias: pathToFileURL(other).href },
  ]) {
    write(join(plugin, "package.json"), { dependencies });
    assert.throws(() => boundary.register(plugin, name), blocked);
  }

  write(join(plugin, "package.json"), { imports: { "#hidden": "innocent/feature" } });
  assert.throws(() => boundary.register(plugin, name), blocked);
});

test("registered packages without manifests cannot depend on each other in either registration order", (t) => {
  const { root, plugin, modules, boundary } = fixture(t);
  const other = join(root, "sibling");
  mkdirSync(other);
  write(join(plugin, "package.json"), { dependencies: { alias: "npm:@example/other@1" } });

  boundary.register(plugin, name);
  assert.throws(() => boundary.register(other, "@example/other"), blocked);
  boundary.close();
  boundary.register(other, "@example/other");
  assert.throws(() => boundary.register(plugin, name), blocked);

  write(join(other, "package.json"), { name: "@example/other" });
  link(other, join(modules, "renamed"));
  write(join(plugin, "package.json"), { dependencies: { renamed: "*" } });
  assert.throws(() => boundary.register(plugin, name), blocked);
});

test("pnpm links, shared subpaths, self references, builtins and private vendor imports work", async (t) => {
  const { plugin, modules, boundary } = fixture(t);
  const installed = join(modules, name);
  link(plugin, installed);
  const shared = [
    "@plaios/core",
    "@plaios/microfrontend",
    "@plaios/systems",
    "@plaios/remote-client",
    "@plaios/voice-profile",
  ];

  for (const dependency of shared) {
    const root = join(modules, ".pnpm", dependency.replace("/", "+") + "@1", "node_modules", dependency);
    write(join(root, "package.json"), {
      name: dependency,
      exports: dependency === "@plaios/voice-profile"
        ? { "./profile": "./index.mjs", "./effect": "./index.mjs" }
        : { ".": "./index.mjs", "./domain": "./index.mjs" },
    });
    write(join(root, "index.mjs"), `export default ${JSON.stringify(dependency)}`);
    link(root, join(modules, dependency));
  }

  write(join(plugin, "package.json"), {
    name,
    exports: { "./local": "./local.mjs" },
    imports: { "#vendor/*": "./vendor/*.mjs" },
    dependencies: Object.fromEntries(shared.map((id) => [id, "*"])),
  });
  write(join(plugin, "local.mjs"), "export default 42");
  write(join(plugin, "vendor", "vendor.mjs"), "export default 23");
  write(join(plugin, "index.mjs"), `
    import { basename } from "node:path";
    import { readFile } from "fs";
    import local from "@plaios/fixture/local";
    import vendor from "#vendor/vendor";
    export const values = [basename("/a/b"), typeof readFile, local, vendor];
    export const load = async (id) => (await import(id)).default;
  `);

  boundary.register(installed, name);
  const file = resolvePluginEntry(installed, "./index.mjs");
  const entry = await import(pathToFileURL(file).href + "?agent-os-package-version=1");
  assert.deepEqual(entry.values, ["b", "function", 42, 23]);
  assert.equal(await entry.load("./local.mjs?v=1"), 42);
  assert.equal(await entry.load(pathToFileURL(join(plugin, "local.mjs")).href), 42);
  assert.equal(await entry.load("@plaios/core/domain"), "@plaios/core");

  for (const id of shared) {
    if (id === "@plaios/voice-profile") {
      assert.equal(await entry.load(id + "/profile"), id);
      assert.equal(await entry.load(id + "/effect"), id);
      continue;
    }

    assert.equal(await entry.load(id), id);
  }
});

test("ESM checks static, nested and late imports, even without manifests or package.json", async (t) => {
  const { root, plugin, modules, boundary } = fixture(t);
  const outside = join(root, "outside.mjs");
  write(outside, "export default 'outside'");
  write(join(plugin, "nested", "loader.mjs"), "export const load = (id) => import(id)");
  write(join(plugin, "index.mjs"), "export * from './nested/loader.mjs'");
  write(join(plugin, "static.mjs"), "import '../outside.mjs'");
  write(join(modules, "aliased", "agent-os.package.yaml"), "schemaVersion: 1");
  write(join(modules, "aliased", "index.js"), "module.exports = 1");
  write(join(root, "other-folder", "index.js"), "module.exports = 1");
  link(join(root, "other-folder"), join(modules, "linked-dir"));
  link(outside, join(plugin, "escape.mjs"));
  link(outside, join(modules, "ordinary", "index.js"));

  boundary.register(plugin, name);
  await assert.rejects(import(join(plugin, "static.mjs")), blocked);
  const { load } = await import(join(plugin, "index.mjs"));

  for (const source of [
    "../../outside.mjs",
    "../../outside.mjs?cache-bust",
    outside,
    pathToFileURL(outside).href + "#hash",
    "../escape.mjs",
    "@plaios/app-dynamic",
    "@plaios/another-plugin/private",
    "@plaios/core-fake",
    "plaios",
    "aliased",
    "linked-dir",
    "ordinary",
    "data:text/javascript,export default 1",
  ]) {
    await assert.rejects(load(source), blocked, source);
  }
});

test("CommonJS and createRequire enforce both paths and package identities", async (t) => {
  const { root, plugin, modules, boundary } = fixture(t);
  const outside = join(root, "outside.cjs");
  write(outside, "module.exports = 900");
  write(join(plugin, "local.cjs"), "module.exports = 10");
  write(join(plugin, "index.cjs"), "module.exports = id => require(id)");
  write(join(plugin, "index.mjs"), `
    import { createRequire } from "node:module";
    export const load = createRequire(import.meta.url);
  `);
  write(join(modules, "library", "index.js"), "module.exports = require('./nested.cjs')");
  write(join(modules, "library", "nested.cjs"), "module.exports = 100");
  link(outside, join(plugin, "escape.cjs"));
  link(outside, join(modules, "library", "alias.cjs"));
  boundary.register(plugin, name);

  const commonJS = require(join(plugin, "index.cjs"));
  const esm = await import(join(plugin, "index.mjs"));

  for (const load of [commonJS, esm.load]) {
    assert.equal(load("./local.cjs"), 10);
    assert.equal(load("library"), 100);
    assert.equal(load("node:path").basename("/a/b"), "b");

    for (const id of ["../outside.cjs", outside, "./escape.cjs", "library/alias.cjs", "@plaios/other"]) {
      assert.throws(() => load(id), blocked, id);
    }
  }
});

test("runtime lifetimes are independent and unrelated projects keep their own resolution", async (t) => {
  const { root, plugin, modules, boundary } = fixture(t);
  const other = new PluginBoundary();
  t.after(() => other.close());
  const thirdParty = join(modules, "other-plugin");
  write(join(thirdParty, "index.js"), "module.exports = 5");
  write(join(modules, "@plaios/other", "index.js"), "module.exports = 42");
  write(join(plugin, "index.mjs"), "export const load = id => import(id)");
  write(join(root, "unrelated.cjs"), "module.exports = require('@plaios/other')");

  boundary.register(plugin, name);
  boundary.register(plugin, name);
  boundary.register(thirdParty, "other-plugin");
  other.register(plugin, name);
  const { load } = await import(join(plugin, "index.mjs"));
  assert.equal(require(join(root, "unrelated.cjs")), 42);
  await assert.rejects(load("other-plugin"), blocked);
  boundary.close();
  boundary.close();
  await assert.rejects(load("@plaios/other"), blocked);
  other.close();
  assert.equal((await load("@plaios/other")).default, 42);
  boundary.register(plugin, name);
  await assert.rejects(load("@plaios/other/index.js"), blocked);
});

test("Vite checks the importer's own paths, including /@fs/, aliases, symlinks and raw assets", async (t) => {
  const { plugin, root, modules, boundary } = fixture(t);
  const importer = join(plugin, "view.js");
  const outside = join(root, "other.js");

  for (const id of ["react", "react-dom"]) {
    link(dirname(require.resolve(id + "/package.json")), join(modules, id));
  }

  write(importer, "import './local.js'; import 'react/jsx-runtime'");
  write(join(plugin, "local.js"), "export default 1");
  write(join(plugin, "invalid.js"), "import '../other.js'");
  write(outside, "export default 2");
  link(outside, join(plugin, "escape.js"));
  boundary.register(plugin, name);

  const vite = await createServer({
    root,
    configFile: false,
    server: { middlewareMode: true, hmr: { server: createHttpServer() }, watch: null },
    optimizeDeps: { noDiscovery: true },
    resolve: { alias: { "alias-to-outside": outside } },
    plugins: [react(), boundary.vitePlugin()],
  });
  t.after(() => vite.close());
  const container = vite.environments.client.pluginContainer;
  const view = await vite.transformRequest("/" + relative(root, importer));
  assert.match(view!.code, /local\.js/);
  assert.ok(await container.resolveId("/@react-refresh", importer));
  assert.ok(await container.resolveId("./other.js", join(root, "host.js")));
  await assert.rejects(container.resolveId("../other.js", "/@fs/" + importer), blocked);
  await assert.rejects(vite.transformRequest("/fixture/invalid.js"), blocked);

  for (const id of [
    "../other.js?raw",
    "/@fs/" + outside,
    pathToFileURL(outside).href,
    "./escape.js?url",
    "@plaios/other/web",
    "@plaios/app-dynamic",
    "alias-to-outside",
  ]) {
    await assert.rejects(container.resolveId(id, importer + "?v=1"), blocked, id);
  }

  boundary.close();
  assert.ok(await container.resolveId("../other.js", importer));
  boundary.register(plugin, name);
  await assert.rejects(container.resolveId("../other.js", importer), blocked);
});
