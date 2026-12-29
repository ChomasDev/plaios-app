import { existsSync, realpathSync } from "node:fs";
import { isBuiltin, registerHooks, type ModuleHooks, type ResolveHookSync } from "node:module";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin, ResolvedConfig } from "vite";

import {
  dependencyRoot,
  inspectPlugin,
  ownsFile,
  packageId,
  PluginBoundaryError,
  type PluginPackage,
  resolvePluginEntry,
} from "./plugin-boundary/packages.js";

export { PluginBoundaryError, resolvePluginEntry };

export function assertPluginPackage(packageRoot: string, packageName: string): void {
  inspectPlugin(packageRoot, packageName);
}

function filePath(id: string): string {
  if (/^file:/i.test(id)) return fileURLToPath(id);

  const path = id.replace(/[?#].*$/, "");

  if (!path.startsWith("/@fs/")) return isAbsolute(path) ? resolve(path) : path;

  return fileURLToPath("file:///" + path.slice(5).replace(/^\/+/, ""));
}

function outside(owner: PluginPackage, specifier: string): never {
  throw new PluginBoundaryError(`${owner.name} cannot import ${specifier} outside its package.`);
}

function checkDependency(source: PluginPackage, target: PluginPackage): void {
  if (source.dependencies.has(target.name) || source.dependencies.has(target.root)) {
    outside(source, target.name);
  }
}

/** One hook per live runtime. Only the registered packages' own files are importers. */
export class PluginBoundary {
  private readonly plugins = new Map<string, PluginPackage>();
  private hooks?: ModuleHooks;

  register(packageRoot: string, packageName: string): void {
    const registered = this.plugins.get(packageName);

    if (registered && registered.root === realpathSync(packageRoot)) return;

    const plugin = inspectPlugin(packageRoot, packageName);

    for (const other of this.plugins.values()) {
      checkDependency(plugin, other);
      checkDependency(other, plugin);
    }

    this.plugins.set(packageName, plugin);
    this.hooks ??= registerHooks({ resolve: this.resolveModule });
  }

  close(): void {
    this.hooks?.deregister();
    this.hooks = undefined;
    this.plugins.clear();
  }

  private readonly resolveModule: ResolveHookSync = (specifier, context, nextResolve) => {
    const parent = context.parentURL;

    if (!parent?.startsWith("file:") || isBuiltin(specifier)) {
      return nextResolve(specifier, context);
    }

    const importer = fileURLToPath(parent);
    const owner = this.owner(importer);

    if (!owner) return nextResolve(specifier, context);

    const root = this.importRoot(owner, importer, specifier);
    const result = nextResolve(specifier, context);

    if (!result.url.startsWith("file:")) outside(owner, specifier);

    this.checkTarget(owner, root, specifier, fileURLToPath(result.url));

    return result;
  };

  vitePlugin(): Plugin {
    const boundary = this;

    return {
      name: "plaios-plugin-boundary",
      enforce: "pre",
      resolveId: {
        order: "pre",
        async handler(source, importer, options) {
          if (!importer || isBuiltin(source)) return null;

          const file = filePath(importer);
          const owner = boundary.owner(file);

          if (!owner) return null;

          const config = this.environment.config;

          // HMR plugins also serve virtual public IDs. Never treat /@fs/ paths as virtual.
          const virtual = /^\/@[\w-]+$/.test(source);
          const root = virtual ? undefined : boundary.importRoot(owner, file, source, config);
          const result = await this.resolve(source, importer, { ...options, skipSelf: true });

          if (!result) return null;

          if (virtual && result.id === source && !existsSync(source)) return result;

          const target = filePath(result.id);

          // Vite may prebundle a dependency in its own cache before that file exists.
          const cached = root && root !== owner.root && ownsFile(resolve(config.cacheDir), target);

          if (cached) return result;

          boundary.checkTarget(owner, root, source, target);

          return result;
        },
      },
    };
  }

  private owner(file: string): PluginPackage | undefined {
    let owner: PluginPackage | undefined;

    for (const plugin of this.plugins.values()) {
      if (owner && owner.root.length >= plugin.root.length) continue;

      if (ownsFile(plugin.root, file) || ownsFile(plugin.installed, file)) owner = plugin;
    }

    return owner;
  }

  private importRoot(owner: PluginPackage, importer: string, specifier: string, vite?: ResolvedConfig) {
    if (specifier.startsWith("#")) return owner.root;

    const path = filePath(specifier);

    if (path.startsWith(".") || isAbsolute(path)) {
      const file = resolve(dirname(importer), path);

      if (!ownsFile(owner.root, file) && !ownsFile(owner.installed, file)) {
        outside(owner, specifier);
      }

      return owner.root;
    }

    const parts = path.split("/");

    if (/[:%\\]/.test(path) || parts.includes("..") || parts.includes("node_modules")) {
      outside(owner, specifier);
    }

    const name = packageId(path);

    if (name === owner.name) return owner.root;

    if (this.plugins.has(name)) outside(owner, specifier);

    const base = vite?.resolve.dedupe.includes(name) ? join(vite.root, "index.html") : importer;
    const root = dependencyRoot(owner.name, name, base);
    const dependency = root && this.owner(join(root, "package.json"));

    if (dependency && dependency !== owner) outside(owner, specifier);

    return root;
  }

  private checkTarget(
    owner: PluginPackage,
    root: string | undefined,
    specifier: string,
    file: string,
  ): void {
    if (!root || !isAbsolute(file)) outside(owner, specifier);

    const target = realpathSync(file);
    const plugin = this.owner(target);

    if (!ownsFile(root, target) || (plugin && plugin !== owner)) outside(owner, specifier);
  }
}
