import type {
  CapabilityCatalog,
  DatabaseProvider,
  Environment,
  EventBusProvider,
  MainDirectory,
  Memory,
  System1,
  System2,
} from "@plaios/core/domain";

import { ArtifactStore } from "./artifact-store.js";
import { openLibrary, privateDataDirectory, storageKey } from "./asset-access.js";
import { assetJobs, ownerAccess } from "./asset-jobs.js";
import {
  databaseView,
  environmentView,
  eventView,
  memoryView,
  providerView,
  system1View,
  system2View,
  validEnvironmentKey,
} from "./service-views.js";
import type { DynamicComponentConfig, DynamicManifestInterface } from "./types.js";

export interface ComponentServices {
  projectRoot: string;
  ownerId?: string;
  env?: Environment;
  providers: Environment[];
  database?: DatabaseProvider;
  memory?: Memory;
  events?: EventBusProvider;
  discovery?: CapabilityCatalog;
  main: MainDirectory;
  system1?: System1;
  system2?: System2;
  economyModel?: System2;
}

const reserved = new Set([
  "assets", "assetJobs", "assetNamespace", "artifacts", "dataDirectory",
  "__proto__", "constructor", "prototype", "database", "env", "providers", "memory",
  "system1", "system2", "economyModel", "capabilityDiscovery", "discovery", "main",
  "approvals", "events", "ownerId", "contextProviders", "signal", "cwd",
]);

function assertConfigKey(key: string): void {
  if (reserved.has(key)) {
    throw new Error("Reserved host option: " + key);
  }
}

function assertEnvironmentKey(key: string): void {
  if (!validEnvironmentKey(key)) {
    throw new Error("Invalid or reserved environment key: " + key);
  }
}

export function validateComponentConfig(config: Record<string, unknown>): void {
  for (const key of Object.keys(config)) assertConfigKey(key);
}

export function componentOptions(
  manifest: DynamicManifestInterface,
  definition: DynamicComponentConfig,
  services: ComponentServices,
  signal: AbortSignal,
): Record<string, unknown> {
  const configured = definition.config ?? {};
  validateComponentConfig(configured);

  const environmentKeys = new Set(manifest.environmentKeys ?? []);
  const fields = manifest.config ?? [];
  const options: Record<string, unknown> = {
    cwd: services.projectRoot,
    workingDirectory: services.projectRoot,
    ...structuredClone(configured),
    ownerId: services.ownerId,
  };

  for (const field of fields) {
    if (typeof field.key !== "string") continue;
    assertConfigKey(field.key);

    let value = configured[field.key];
    if (typeof field.env === "string") {
      assertEnvironmentKey(field.env);
      environmentKeys.add(field.env);

      if (value === undefined || value === "") {
        value = services.env ? services.env.get(field.env) : process.env[field.env];
      }
    }

    if ((value === undefined || value === "") && Object.hasOwn(field, "default")) value = field.default;
    if ((value === undefined || value === "") && field.required === true) {
      const hint = typeof field.env === "string" ? " (" + field.env + ")" : "";
      throw new Error("Missing required config " + field.key + hint);
    }

    if (value !== undefined && value !== "") options[field.key] = coerce(structuredClone(value), field.type);
  }

  for (const key of environmentKeys) assertEnvironmentKey(key);

  const id = definition.instanceId ?? manifest.id;
  const required = new Set(manifest.required ?? []);
  const dependencies = new Set([...required, ...(manifest.optional ?? [])]);

  for (const dependency of dependencies) {
    let resolved: unknown;

    switch (dependency) {
      case "env":
        if (manifest.kind === "env") {
          resolved = services.providers.length
            ? services.providers.map((provider) => providerView(provider, signal))
            : undefined;
          if (resolved) options.providers = resolved;
          break;
        }

        resolved = services.env && environmentView(services.env, signal, environmentKeys);
        if (resolved) options.env = resolved;
        break;

      case "database":
        if (services.database) {
          const scoped = services.database.scope(id.replaceAll(":", "-"));
          resolved = options.database = databaseView(scoped, signal);
        }
        break;

      case "events":
        if (services.events) {
          resolved = options.events = eventView(services.events.scope(id), signal, manifest.kind === "approvals");
        }
        break;

      case "main":
        resolved = options.main = services.main;
        break;

      case "discovery":
        resolved = services.discovery;
        if (resolved) options.capabilityDiscovery = resolved;
        break;

      case "assetJobs":
        if (!dependencies.has("assets") && !dependencies.has("artifacts")) {
          throw new Error("assetJobs requires assets or artifacts");
        }

        if (services.ownerId) resolved = options.assetJobs = assetJobs(services.ownerId, signal);
        break;

      case "assets":
        if (services.memory && services.ownerId && definition.assetNamespace) {
          resolved = options.assets = openLibrary(services.memory, definition.assetNamespace, services.ownerId, signal);
        }
        break;

      case "artifacts":
        if (services.ownerId) {
          const key = storageKey(definition, services.ownerId);
          const storage = new ArtifactStore(services.projectRoot, key);
          const check = ownerAccess(services.ownerId, signal);
          check();
          options.dataDirectory = privateDataDirectory(services.projectRoot, key);
          resolved = options.artifacts = storage.publisher(check);
        }
        break;

      case "memory":
        if (services.memory) resolved = options.memory = memoryView(services.memory, signal, services.ownerId);
        break;

      case "system1":
        if (services.system1) resolved = options.system1 = system1View(services.system1, signal);
        break;

      case "system2":
        if (services.system2) {
          resolved = options.system2 = system2View(services.system2, signal);
          if (!fields.some((field) => field.key === "model")) options.model = resolved;
        }

        if (configured.economyModelInstance) {
          if (!services.economyModel) {
            throw new Error("Economy model instance is unavailable");
          }

          options.economyModel = system2View(services.economyModel, signal);
        }
        break;

      case "input":
        // Combined transports are composed by the host. A second instance cannot borrow a live input.
        if (manifest.kind !== "output") throw new Error("Only a paired output may depend on its input");
        continue;

      default:
        throw new Error("Unknown constructor dependency " + dependency);
    }

    if (required.has(dependency) && !resolved) {
      throw new Error("Missing required service " + dependency);
    }
  }

  return options;
}

function coerce(value: unknown, type: unknown): unknown {
  if (type === "number") {
    const number = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(number)) throw new Error("Invalid number config value");

    return number;
  }

  if (type !== "boolean" || typeof value === "boolean") return value;
  if (value === "true" || value === "1") return true;
  if (value === "false" || value === "0") return false;

  throw new Error("Invalid boolean config value");
}
