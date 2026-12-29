import { isRecord, type DynamicManifestInterface } from "./types.js";

type Config = Record<string, unknown>;
type SecretKey = (key: string) => boolean;

function isSecretName(name: unknown): boolean {
  if (typeof name !== "string") return false;

  const key = name.replace(/[-_.\s]/g, "");

  return /(?:password|passwd|passphrase|apikey|secret|authorization|cookie|credential)/i.test(key)
    || /(?:token\d*|privatekey|accesskey|auth|bearer|pwd)$/i.test(key)
    || /^(?:pass|tokens)$/i.test(key);
}

function secretKeys(manifest: DynamicManifestInterface): SecretKey {
  const keys = new Set<string>();
  // Environment providers may store arbitrary names. Only declared settings can be public.
  const environmentSettings = manifest.kind === "env"
    ? new Set(manifest.config?.map((field) => field.key))
    : undefined;

  if (manifest.kind === "env") keys.add("values");

  for (const field of manifest.config ?? []) {
    if (typeof field.key !== "string") continue;

    if (field.type === "secret" || isSecretName(field.env)) keys.add(field.key);
  }

  return (key: string) => (environmentSettings !== undefined && !environmentSettings.has(key))
    || keys.has(key)
    || isSecretName(key);
}

function isSecretEntry(value: unknown, isSecret: SecretKey): boolean {
  if (!isRecord(value)) return false;

  if (value.type === "secret") return true;

  const key = value.key ?? value.name;

  return typeof key === "string" && isSecret(key) && Object.hasOwn(value, "value");
}

function containsSecret(value: unknown, isSecret: SecretKey): boolean {
  if (Array.isArray(value)) return value.some((item) => containsSecret(item, isSecret));

  if (isSecretEntry(value, isSecret)) return true;

  if (isRecord(value)) {
    return Object.entries(value).some(([key, item]) => isSecret(key) || containsSecret(item, isSecret));
  }

  if (typeof value !== "string") return false;

  if (/-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/.test(value)) return true;

  // Some settings, including SSH devices, are stored as JSON strings.
  if (!/^\s*(?:\{|\[)/.test(value)) return false;

  try {
    return containsSecret(JSON.parse(value), isSecret);
  } catch {
    // Partially written JSON may already contain credentials.
    return true;
  }
}

export function publicConfig(
  manifest: DynamicManifestInterface,
  configured: Config,
): { config: Config; configFields?: DynamicManifestInterface["config"] } {
  const isSecret = secretKeys(manifest);

  function visible(record: Config): Config {
    const result = { ...record };

    for (const [key, value] of Object.entries(record)) {
      if (isSecret(key) || isSecretEntry(value, isSecret)) {
        delete result[key];
        continue;
      }

      // Reordering a partially visible list could attach a credential to a different account.
      if (isRecord(value)) result[key] = visible(value);
      else if (containsSecret(value, isSecret)) delete result[key];
    }

    return result;
  }

  const config = visible(configured);
  const configFields = manifest.config?.flatMap((field) => {
    const { key, type, description, env, required } = field;

    if (typeof key !== "string") return [];

    const metadata: Config = { key };

    if (typeof description === "string") metadata.description = description;

    if (typeof env === "string") metadata.env = env;

    if (typeof required === "boolean") metadata.required = required;

    if (isSecret(key) || (Object.hasOwn(configured, key) && !Object.hasOwn(config, key))) {
      return [{ ...metadata, type: "secret" }];
    }

    if (typeof type === "string") metadata.type = type;

    if (Object.hasOwn(field, "default") && !containsSecret(field.default, isSecret)) {
      metadata.default = field.default;
    }

    return [metadata];
  });

  return structuredClone(configFields ? { config, configFields } : { config });
}

export function mergeConfig(
  manifest: DynamicManifestInterface,
  current: Config,
  incoming: Config,
): Config {
  const isSecret = secretKeys(manifest);

  function merge(previous: Config, updates: Config, privateMap = false): Config {
    const result: Config = Object.assign(Object.create(null), updates);

    for (const key of new Set([...Object.keys(previous), ...Object.keys(updates)])) {
      const old = Object.hasOwn(previous, key) ? previous[key] : undefined;
      const value = Object.hasOwn(updates, key) ? updates[key] : undefined;
      const secret = privateMap || isSecret(key) || isSecretEntry(old, isSecret);

      if (isRecord(old) && isRecord(value)) {
        result[key] = merge(old, value, secret);
        continue;
      }

      if (!secret && !containsSecret(old, isSecret)) continue;

      const empty = value == null
        || (typeof value === "string" && !value.trim())
        || (Array.isArray(value) && !value.length)
        || (isRecord(value) && !Object.keys(value).length);

      if (empty) {
        if (old === undefined) delete result[key];
        else result[key] = old;

        continue;
      }

      if (isRecord(old) && (!secret || (manifest.kind === "env" && key === "values"))) {
        throw new TypeError("A configuration object with hidden values must remain an object");
      }
    }

    return result;
  }

  return structuredClone(merge(current, incoming));
}
