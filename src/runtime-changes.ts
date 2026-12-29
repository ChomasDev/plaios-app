import type { DynamicAppConfig } from "./types.js";

/** Only one edit can replace the active composition or write plaios.yaml at a time. */
export class RuntimeChanges {
  private pending = Promise.resolve();
  private closed = false;

  schedule<T>(edit: () => Promise<T>): Promise<T> {
    if (this.closed) return Promise.reject(new Error("Runtime is closing"));

    const result = this.pending.then(edit);
    this.pending = result.then(() => {}, () => {});

    return result;
  }

  async drain(): Promise<void> {
    this.closed = true;
    await this.pending;
  }
}

export function instanceConfig(config: DynamicAppConfig, instanceId: string) {
  const definition = config.components.find((component) => component.instanceId === instanceId);
  if (!definition) throw new Error("Unknown component instance: " + instanceId);

  return definition;
}

/** Reject conflicting edits before the healthy listener can be removed. */
export function configurePort(config: DynamicAppConfig, instanceId: string, port: number | null): void {
  const definition = instanceConfig(config, instanceId);
  if (port === null) {
    delete definition.webPort;
    return;
  }

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("La porta deve essere un numero intero tra 1 e 65535.");
  }

  if (port === config.server.port) throw new Error("Questa porta è riservata a Main.");
  if (config.components.some((other) => other !== definition && other.webPort === port)) {
    throw new Error("Questa porta è già assegnata a un altro plugin.");
  }

  definition.webPort = port;
}
