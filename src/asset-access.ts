import { createHash } from "node:crypto";
import { join } from "node:path";
import type { AssetLibrary, AssetLibraryProvider, Memory } from "@plaios/core/domain";

import { ownerAccess } from "./asset-jobs.js";
import type { DynamicComponentConfig } from "./types.js";

const reserved = new Set(["host", "plaios-chat", "user-memory", "chat-history", "protocol", "night-reflection"]);

export function validateAssetNamespace(value: unknown): string {
  if (typeof value !== "string" || !/^[a-z][a-z0-9-]{0,62}$/.test(value) || reserved.has(value)) {
    throw new Error("Invalid or reserved assetNamespace");
  }

  return value;
}

/** Separate plugin file paths from public instance names and from changes of identity. */
export function storageKey(component: DynamicComponentConfig, ownerId: string): string {
  const identity = [
    ownerId,
    component.package,
    component.interface,
    component.instanceId,
    component.assetNamespace ?? null,
  ];

  return createHash("sha256").update(JSON.stringify(identity)).digest("hex");
}

export function privateDataDirectory(root: string, key: string): string {
  return join(root, ".agent-os", "plugin-data", key);
}

function supportsAssets(provider: Memory): provider is Memory & AssetLibraryProvider {
  return "openAssets" in provider && typeof provider.openAssets === "function";
}

export function openLibrary(
  memory: Memory,
  namespace: string,
  ownerId: string,
  signal: AbortSignal,
): AssetLibrary | undefined {
  if (!supportsAssets(memory)) return;

  const check = ownerAccess(ownerId, signal);
  check();

  const library = memory.openAssets({ namespace: validateAssetNamespace(namespace), ownerId });

  function bind<K extends keyof AssetLibrary>(key: K): AssetLibrary[K] {
    const operation = library[key];
    if (typeof operation !== "function") {
      throw new Error("Missing asset operation " + key);
    }

    return (async (...args: unknown[]) => {
      check();
      const result = await Reflect.apply(operation, library, structuredClone(args));
      check();

      return structuredClone(result);
    }) as AssetLibrary[K];
  }

  return Object.freeze({
    list: bind("list"),
    save: bind("save"),
    remove: bind("remove"),
    link: bind("link"),
    linkNamed: bind("linkNamed"),
    images: bind("images"),
    attach: bind("attach"),
    readImage: bind("readImage"),
    removeImage: bind("removeImage"),
  });
}
