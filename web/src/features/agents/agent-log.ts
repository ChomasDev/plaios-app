import { formatElapsed } from "../../shared/format.js";
import type { ChatStep } from "../../shared/types.js";

export interface LogLine { at: string; level: "info" | "error"; source: string; text: string }

const MAX_TEXT = 400;

/** The same work as plain lines in time order: when each action started, what it was given and how it ended. */
export function logLines(steps: readonly ChatStep[], parentId?: string): LogLine[] {
  const own = parentId === undefined ? steps : steps.filter((step) => step.parentId === parentId);

  return own.flatMap(linesOf).sort((a, b) => a.at.localeCompare(b.at));
}

function linesOf(step: ChatStep): LogLine[] {
  const { kind, label, startedAt, endedAt, status, input, output, detail, parentId } = step;
  const source = kind === "thought" ? "pensiero" : kind === "agent" ? "subagente" : parentId ? `${label} (subagente)` : label;
  const took = startedAt && endedAt ? ` (${formatElapsed(Date.parse(endedAt) - Date.parse(startedAt))})` : "";

  if (kind === "todo" || kind === "plan") return [];
  if (kind === "thought") return startedAt ? [{ at: startedAt, level: "info", source, text: line(output) }] : [];

  const lines: LogLine[] = [];
  if (startedAt) lines.push({ at: startedAt, level: "info", source, text: kind === "agent" ? `avviato: ${label}` : line(input ?? detail) });
  if (endedAt && status !== "running") {
    const result = line(kind === "agent" ? detail : output ?? detail);
    lines.push({ at: endedAt, level: status === "failed" ? "error" : "info", source, text: `${result || (status === "failed" ? "non riuscito" : "completato")}${took}` });
  }

  return lines;
}

function line(text = ""): string {
  const short = text.replace(/\s+/g, " ").trim();

  return short.length > MAX_TEXT ? `${short.slice(0, MAX_TEXT - 1)}…` : short;
}
