import type {
  AIProcessOptions,
  Database,
  Environment,
  EventBus,
  EventHandler,
  EventInput,
  Memory,
  MemoryAssociation,
  MemoryEntry,
  MemoryQuery,
  System1,
  System2,
} from "@plaios/core/domain";

import { memoryUserId } from "./agent-memory-context.js";
import { turns } from "./turn-scope.js";

/** Only methods named by the port are callable. No provider, admin API or lifecycle methods. */
function method<T extends object, K extends keyof T>(source: T, key: K, signal: AbortSignal): T[K] {
  const operation = source[key];

  if (typeof operation !== "function") {
    throw new Error("Missing contract method " + String(key));
  }

  return ((...args: unknown[]) => {
    signal.throwIfAborted();

    return Reflect.apply(operation, source, args);
  }) as T[K];
}

export function databaseView(source: Database, signal: AbortSignal): Database {
  return Object.freeze({
    namespace: source.namespace,
    init: method(source, "init", signal),
    add: method(source, "add", signal),
    get: method(source, "get", signal),
    set: method(source, "set", signal),
    update: method(source, "update", signal),
    delete: method(source, "delete", signal),
  });
}

export function memoryView(source: Memory, signal: AbortSignal, ownerId?: string): Memory {
  function identity(): string | undefined {
    signal.throwIfAborted();

    const turn = turns.getStore();
    if (turn?.finished) return;

    return memoryUserId(turn?.origin ?? { userId: ownerId });
  }

  async function get(id: string): Promise<MemoryEntry | undefined> {
    const userId = identity();
    if (!userId) return;

    const entry = await source.get(id);
    return entry?.userId === userId ? structuredClone(entry) : undefined;
  }

  return Object.freeze({
    async remember(entry: MemoryEntry) {
      const userId = identity();
      const copy = structuredClone(entry);
      if (!userId || (copy.userId && copy.userId !== userId)) {
        throw new Error("Cannot write outside the current user's memory");
      }

      const previous = await source.get(copy.id);
      if (previous && previous.userId !== userId) throw new Error("Memory id is unavailable");

      signal.throwIfAborted();
      await source.remember({ ...copy, userId });
    },
    get,
    ...(source.associate ? {
      async associate(edge: MemoryAssociation) {
        const userId = identity();
        const copy = structuredClone(edge);
        if (!userId || userId !== copy.userId) throw new Error("Cannot link another user's memories");

        await source.associate!(copy);
      },
    } : {}),
    async recall(query: MemoryQuery = {}) {
      const userId = identity();
      if (!userId || (query.userId && query.userId !== userId)) return [];

      const entries = await source.recall({ ...structuredClone(query), userId });

      return structuredClone(entries.filter((entry) => entry.userId === userId));
    },
    async forget(id: string) {
      if (!await get(id)) return false;

      signal.throwIfAborted();

      return source.forget(id);
    },
    async clear(query: MemoryQuery = {}) {
      const userId = identity();
      if (!userId || (query.userId && query.userId !== userId)) return 0;

      return source.clear({ ...structuredClone(query), userId });
    },
  });
}

export function validEnvironmentKey(key: string): boolean {
  return typeof key === "string" && /^[A-Za-z_][A-Za-z_0-9]*$/.test(key) && !/^PLAIOS_ADMIN_/i.test(key);
}

export function environmentView(
  source: Environment,
  signal: AbortSignal,
  keys: ReadonlySet<string>,
): Environment {
  return environmentAccess(source, signal, keys);
}

/** Environment composition can read the entire source except for host credentials. */
export function providerView(source: Environment, signal: AbortSignal): Environment {
  return environmentAccess(source, signal);
}

function environmentAccess(
  source: Environment,
  signal: AbortSignal,
  keys?: ReadonlySet<string>,
): Environment {
  const get = (key: string) => {
    signal.throwIfAborted();

    if (!validEnvironmentKey(key) || (keys && !keys.has(key))) return;

    return source.get(key);
  };

  return Object.freeze({
    get,
    getRequired(key: string) {
      const value = get(key);
      if (value === undefined) {
        throw new Error("Missing or undeclared environment key " + key);
      }

      return value;
    },
    has: (key: string) => get(key) !== undefined,
    getOrDefault: (key: string, fallback: string) => get(key) ?? fallback,
    getAll() {
      signal.throwIfAborted();
      if (!keys) {
        return Object.fromEntries(Object.entries(source.getAll()).filter(([name]) => validEnvironmentKey(name)));
      }

      const values: Record<string, string> = {};
      for (const key of keys) {
        const value = get(key);
        if (value !== undefined) values[key] = value;
      }

      return values;
    },
  });
}

export function eventView(source: EventBus, signal: AbortSignal, approvals: boolean): EventBus {
  const subscriptions = new Set<() => void>();

  signal.addEventListener("abort", () => {
    for (const unsubscribe of subscriptions) unsubscribe();
    subscriptions.clear();
  }, { once: true });

  return Object.freeze({
    async publish(event: EventInput) {
      signal.throwIfAborted();

      const copy = structuredClone(event);
      if (typeof copy.type !== "string" || copy.type.trim() !== copy.type) {
        throw new Error("Invalid event type");
      }
      if (/^(turn|capability)\./i.test(copy.type) || (!approvals && /^approval\./i.test(copy.type))) {
        throw new Error("Reserved event type");
      }

      const turn = turns.getStore();
      if (turn?.finished || turn?.origin.guest || turn?.origin.metadata?.guest) {
        throw new Error("Cannot publish from a guest or completed turn");
      }

      if (turn && copy.userId && copy.userId !== memoryUserId(turn.origin)) {
        throw new Error("Cannot publish for another user");
      }

      return turns.exit(() => source.publish(copy));
    },
    subscribe(type: string, handler: EventHandler) {
      signal.throwIfAborted();

      const remove = source.subscribe(type, (event) => {
        if (!signal.aborted) return turns.exit(() => handler(structuredClone(event)));
      });

      subscriptions.add(remove);

      return () => {
        if (subscriptions.delete(remove)) remove();
      };
    },
  });
}

export function system1View(source: System1, signal: AbortSignal): System1 {
  const ask = method(source, "ask", signal);

  return Object.freeze({
    model: source.model,
    async ask(...args: Parameters<System1["ask"]>) {
      signal.throwIfAborted();

      const turn = turns.getStore();
      if (!turn) return ask(...args);

      const [state, questions, options] = args;
      let active = true;
      let reported = false;

      try {
        return await ask(state, questions, {
          ...options,
          onUsage(usage) {
            if (!active || !Number.isSafeInteger(usage.calls) || usage.calls < 1) return;

            reported = true;
            turn.usage(usage);
            if (options?.onUsage !== turn.usage) options?.onUsage?.(usage);
          },
        });
      } finally {
        active = false;
        if (!reported) turn.usage({ model: source.model, calls: 1, estimated: true });
      }
    },
  });
}

export function system2View(source: System2, signal: AbortSignal): System2 {
  const processInput = method(source, "processInput", signal);
  const processWithFunctions = method(source, "processWithFunctions", signal);
  const functionCall = method(source, "functionCall", signal);

  function observe<T extends AIProcessOptions>(options?: T) {
    signal.throwIfAborted();

    // Agent loops already pass their own reporter. Account for routing and nested calls once.
    const turn = turns.getStore();
    if (!turn || options?.onUsage) return options;

    return { ...options, onUsage: turn.watchUsage(source.model) };
  }

  return Object.freeze<System2>({
    ...system1View(source, signal),
    provider: source.provider,
    settings: Object.freeze(structuredClone(source.settings)),
    processInput: (input, options) => processInput(input, observe(options)),
    processWithFunctions: (input, functions, options) => processWithFunctions(input, functions, observe(options)),
    functionCall: (input, definition, options) => functionCall(input, definition, observe(options)),
  });
}
