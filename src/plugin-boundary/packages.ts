import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { findPackageJSON, isBuiltin } from "node:module";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";

import { isRecord } from "../types.js";
import { reservedDependency } from "./package-policy.js";

export class PluginBoundaryError extends Error {
  readonly code = "ERR_PLAIOS_PLUGIN_BOUNDARY";
  override readonly name = "PluginBoundaryError";
}

export interface PluginPackage {
  installed: string;
  root: string;
  name: string;
  dependencies: Set<string>;
}

export function ownsFile(root: string, file: string): boolean {
  if (!file.startsWith(root + sep)) return false;

  return !file.slice(root.length + 1).split(sep).includes("node_modules");
}

function localPath(root: string, target: string): string {
  const path = resolve(root, target);

  if (!target.startsWith("./") || /[?#%\\]/.test(target) || !ownsFile(root, path)) {
    throw new PluginBoundaryError(`Expected a path inside the plugin package, received ${target}.`);
  }

  // Conditional exports and import patterns need not exist until the selected entry is loaded.
  if (!existsSync(path)) return path;

  const file = realpathSync(path);

  if (!ownsFile(root, file)) {
    throw new PluginBoundaryError(`Package path ${target} resolves outside its package.`);
  }

  return file;
}

export function resolvePluginEntry(packageRoot: string, target: string): string {
  const file = localPath(realpathSync(packageRoot), target);

  if (!statSync(file).isFile()) {
    throw new PluginBoundaryError(`Package export ${target} must resolve to a file.`);
  }

  return file;
}

function readPackage(root: string): Record<string, unknown> {
  if (!existsSync(join(root, "package.json"))) return {};

  const file = resolvePluginEntry(root, "./package.json");
  const metadata: unknown = JSON.parse(readFileSync(file, "utf8"));

  if (!isRecord(metadata)) {
    throw new PluginBoundaryError("Expected a package.json object.");
  }

  return metadata;
}

export function packageId(specifier: string): string {
  return specifier.split("/").slice(0, specifier.startsWith("@") ? 2 : 1).join("/");
}

function checkName(plugin: string, name: string): void {
  if (reservedDependency(name)) {
    throw new PluginBoundaryError(`${plugin} cannot depend on ${name}. Use a shared PLAIOS contract.`);
  }
}

function checkDependencyRoot(plugin: string, root: string): void {
  const { name } = readPackage(root);

  if (typeof name === "string") checkName(plugin, name);

  if (existsSync(join(root, "agent-os.package.yaml"))) {
    throw new PluginBoundaryError(`${plugin} cannot depend on another plugin (${name ?? "unnamed"}).`);
  }
}

/** Look up the package itself, even when its exports hide package.json or it is a pnpm link. */
export function dependencyRoot(plugin: string, name: string, importer: string): string | undefined {
  checkName(plugin, name);

  let metadata: string | undefined;

  try {
    metadata = findPackageJSON(name, importer);
  } catch (error) {
    // Peer and optional dependencies may be absent. Leave missing imports to the loader.
    if ((error as NodeJS.ErrnoException).code === "ERR_MODULE_NOT_FOUND") return undefined;

    throw error;
  }

  if (!metadata) return undefined;

  const installed = dirname(metadata);
  const root = realpathSync(installed);

  if (root !== installed && !existsSync(join(root, "package.json"))) {
    throw new PluginBoundaryError(`${plugin} cannot use an unidentified link as ${name}.`);
  }

  checkDependencyRoot(plugin, root);

  return root;
}

function* targets(value: unknown): Generator<string> {
  if (typeof value === "string") yield value;

  if (!isRecord(value) && !Array.isArray(value)) return;

  for (const child of Object.values(value)) yield* targets(child);
}

function addDependency(plugin: PluginPackage, name: string, version: unknown): void {
  plugin.dependencies.add(name);

  if (typeof version !== "string") return;

  const alias = /^(?:npm|workspace):((?:@[^/]+\/)?[\w.-]+)(?:@|$)/.exec(version);

  if (alias) plugin.dependencies.add(alias[1]);

  const path = version.replace(/^(?:link|file|workspace):/, "");

  if (isAbsolute(path) || path.startsWith(".") || /^(?:link|file):/.test(version)) {
    checkDependencyRoot(plugin.name, localPath(plugin.root, path));
  }
}

function collectDependencies(plugin: PluginPackage, metadata: Record<string, unknown>): void {
  for (const field of ["dependencies", "optionalDependencies", "peerDependencies"]) {
    const entries = metadata[field];

    if (!isRecord(entries)) continue;

    for (const [name, version] of Object.entries(entries)) addDependency(plugin, name, version);
  }

  for (const field of ["bundleDependencies", "bundledDependencies"]) {
    for (const name of targets(metadata[field])) plugin.dependencies.add(name);
  }

  for (const target of targets(metadata.imports)) {
    if (target.startsWith("#") || isBuiltin(target)) continue;

    if (target.startsWith(".") || isAbsolute(target) || target.includes(":")) {
      localPath(plugin.root, target);
      continue;
    }

    plugin.dependencies.add(packageId(target));
  }
}

export function inspectPlugin(packageRoot: string, name: string): PluginPackage {
  const root = realpathSync(packageRoot);
  const metadata = readPackage(root);
  const plugin: PluginPackage = {
    installed: resolve(packageRoot),
    root,
    name,
    dependencies: new Set(),
  };

  if (existsSync(join(root, "agent-os.package.yaml"))) {
    resolvePluginEntry(root, "./agent-os.package.yaml");
  }

  const main = metadata.main;

  if (typeof main === "string") {
    const relative = !isAbsolute(main) && !main.startsWith(".") && !main.includes(":");
    localPath(root, relative ? "./" + main : main);
  }

  for (const target of targets(metadata.exports)) localPath(root, target);

  collectDependencies(plugin, metadata);

  // A package link can use a different name from the one registered by the host.
  for (const dependency of [...plugin.dependencies]) {
    if (dependency === name) continue;

    const installed = dependencyRoot(name, dependency, join(root, "package.json"));

    if (installed) plugin.dependencies.add(installed);
  }

  return plugin;
}
