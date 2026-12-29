import { format } from "node:util";

import type { HostLogEntry } from "./types.js";

const LIMIT = 1_000;
const METHODS = [["debug", "debug"], ["log", "info"], ["info", "info"], ["warn", "warn"], ["error", "error"]] as const;

interface Capture {
  sinks: Set<HostLogs>;
  restore(): void;
}

const captures = new WeakMap<Console, Capture>();

/** The last host console lines, so Settings can show them without a shell on the machine. */
export class HostLogs {
  private readonly entries: HostLogEntry[] = [];
  private seq = 0;

  record(level: HostLogEntry["level"], args: readonly unknown[]): void {
    this.entries.push({ seq: ++this.seq, at: new Date().toISOString(), level, text: format(...args) });
    if (this.entries.length > LIMIT) this.entries.shift();
  }

  /** Oldest first. */
  list(): HostLogEntry[] {
    return [...this.entries];
  }

  /** Tees the console into the buffer; the terminal still gets every line. */
  capture(target: Console = console): () => void {
    const capture = captures.get(target) ?? install(target);
    capture.sinks.add(this);

    return () => {
      if (!capture.sinks.delete(this) || capture.sinks.size) return;

      capture.restore();
      captures.delete(target);
    };
  }
}

function install(target: Console): Capture {
  const sinks = new Set<HostLogs>();
  const restore = METHODS.map(([method, level]) => {
    const original = target[method];
    const tee = (...args: unknown[]) => {
      for (const log of sinks) log.record(level, args);
      original.apply(target, args);
    };
    target[method] = tee;

    return () => {
      if (target[method] === tee) target[method] = original;
    };
  });

  const capture = { sinks, restore: () => restore.forEach((remove) => remove()) };
  captures.set(target, capture);

  return capture;
}
