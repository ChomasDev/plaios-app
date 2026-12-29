import type { Memory, MemoryIndex } from "@plaios/core/domain";
import { memoryUserId, recallForUser } from "./agent-memory-context.js";
import { isRecord } from "./types.js";

export interface ProtocolDefinition {
  trigger: string;
  instruction: string;
  expansion: string;
  url?: string;
  device?: string;
}

export type ProtocolMemory = Partial<Pick<Memory, "recall" | "remember"> & Pick<MemoryIndex, "listNodes">>;

export function parseProtocolRemember(text: string): ProtocolDefinition | undefined {
  const trimmed = text.trim();
  const quoted = trimmed.match(
    /(?:ricorda(?:\s+che)?|remember(?:\s+that)?)\s+(?:quando\s+(?:ti\s+)?dico|when\s+i\s+say)\s+["“«](.+?)["”»]\s+(?:devi(?:\s+fare)?|fai|do|you\s+(?:should|must)|to)\s+(.+)/is,
  );
  if (quoted?.[1] && quoted[2]) return defineProtocol(quoted[1], quoted[2]);
  const unquoted = trimmed.match(
    /(?:ricorda(?:\s+che)?|remember(?:\s+that)?)\s+(?:quando\s+(?:ti\s+)?dico|when\s+i\s+say)\s+(.+?)\s+(?:devi(?:\s+fare)?|fai|do|you\s+(?:should|must))\s+(.+)/is,
  );
  if (unquoted?.[1] && unquoted[2]) return defineProtocol(unquoted[1], unquoted[2]);
  return undefined;
}

function defineProtocol(trigger: string, instruction: string): ProtocolDefinition {
  const cleanInstruction = instruction.trim().replace(/[.]+\s*$/, "");
  const url = cleanInstruction.match(/https?:\/\/[^\s"'<>]+/i)?.[0]?.replace(/[),.;]+$/, "");
  const onMac = /\b(mac|macos|pc|computer)\b/i.test(cleanInstruction);
  return {
    trigger: stripQuotes(trigger),
    instruction: cleanInstruction,
    expansion: url ? `Apri ${url}${onMac ? " sul Mac" : ""}` : cleanInstruction,
    ...(url ? { url } : {}),
    ...(onMac ? { device: "mac" } : {}),
  };
}

function matchProtocolTrigger(utterance: string, trigger: string): boolean {
  const spoken = normalizePhrase(utterance);
  const expected = normalizePhrase(trigger);
  if (!spoken || !expected) return false;
  if (spoken === expected || spoken.includes(expected) || expected.includes(spoken)) return true;
  const spokenTokens = spoken.split(" ");
  const expectedTokens = expected.split(" ");
  if (expectedTokens.length === 0 || spokenTokens.length > expectedTokens.length + 4) return false;
  return expectedTokens.every((token) =>
    spokenTokens.some((candidate) => candidate === token || levenshtein(candidate, token) <= 2));
}

export function protocolConfirmation(protocol: ProtocolDefinition): string {
  return protocol.url
    ? `Ok, quando dici "${protocol.trigger}" apro ${protocol.url}${protocol.device === "mac" ? " sul Mac" : ""}.`
    : `Ok, quando dici "${protocol.trigger}" eseguo: ${protocol.expansion}.`;
}

export async function saveProtocol(
  memory: ProtocolMemory | undefined,
  userId: string | undefined,
  protocol: ProtocolDefinition,
): Promise<void> {
  if (!memory || !userId || !memoryUserId({ userId })) return;

  const metadata = {
    namespace: "protocol",
    trigger: protocol.trigger,
    expansion: protocol.expansion,
    instruction: protocol.instruction,
    ...(protocol.url ? { url: protocol.url } : {}),
    ...(protocol.device ? { device: protocol.device } : {}),
  };

  if (typeof memory.remember === "function") {
    await memory.remember({
      id: `protocol:${encodeURIComponent(userId)}:${slug(protocol.trigger)}`,
      kind: "procedural",
      content: `When the user says "${protocol.trigger}", ${protocol.expansion}`,
      createdAt: new Date(),
      userId,
      metadata: {
        ...metadata,
        entities: [{ type: "protocol", name: protocol.trigger, data: metadata }],
      },
    });
  }
}

export async function findMatchingProtocol(
  memory: ProtocolMemory | undefined,
  userId: string | undefined,
  utterance: string,
): Promise<ProtocolDefinition | undefined> {
  if (!memory || !userId || !memoryUserId({ userId })) return;

  const protocols = await loadProtocols(memory, userId, utterance);
  return protocols.find((protocol) => matchProtocolTrigger(utterance, protocol.trigger));
}

async function loadProtocols(
  memory: ProtocolMemory,
  userId: string,
  utterance: string,
): Promise<ProtocolDefinition[]> {
  const found: ProtocolDefinition[] = [];

  if (memory.listNodes) {
    const nodes = await memory.listNodes({ type: "protocol", userId });

    for (const node of nodes) {
      if (node.type !== "protocol" || memoryUserId(node) !== userId) continue;

      pushProtocol(found, fromNode(node));
    }
  }

  if (!found.length) {
    const entries = await recallForUser(memory, userId, {
      text: utterance,
      kinds: ["procedural"],
      limit: 20,
      metadata: { namespace: "protocol" },
    });

    for (const entry of entries) pushProtocol(found, fromEntry(entry));
  }

  return found;
}

function fromNode(node: {
  label: string;
  data?: unknown;
  metadata?: Readonly<Record<string, unknown>>;
}): ProtocolDefinition | undefined {
  const data = isRecord(node.data) ? node.data : {};
  const trigger = stringValue(data.trigger) ?? stringValue(node.metadata?.trigger) ?? node.label;
  const instruction = stringValue(data.instruction)
    ?? stringValue(data.expansion)
    ?? stringValue(node.metadata?.expansion)
    ?? trigger;
  if (!trigger) return undefined;
  return defineProtocol(trigger, instruction);
}

function fromEntry(entry: {
  content?: unknown;
  metadata?: Readonly<Record<string, unknown>>;
}): ProtocolDefinition | undefined {
  const metadata = entry.metadata ?? {};
  if (metadata.namespace !== "protocol" && metadata.graphNodeType !== "protocol") return undefined;
  const content = isRecord(entry.content) ? entry.content : {};
  const trigger = stringValue(metadata.trigger)
    ?? stringValue(content.trigger)
    ?? stringValue(content.label);
  const instruction = stringValue(metadata.expansion)
    ?? stringValue(content.expansion)
    ?? stringValue(content.instruction)
    ?? (typeof entry.content === "string" ? entry.content : undefined);
  if (!trigger || !instruction) return undefined;
  return defineProtocol(trigger, instruction);
}

function pushProtocol(output: ProtocolDefinition[], protocol?: ProtocolDefinition): void {
  if (!protocol) return;
  if (output.some((item) => normalizePhrase(item.trigger) === normalizePhrase(protocol.trigger))) return;
  output.push(protocol);
}

function stripQuotes(value: string): string {
  return value.trim().replace(/^["“«]+|["”»]+$/g, "").trim();
}

function slug(value: string): string {
  return normalizePhrase(value).replace(/\s+/g, "-") || "unnamed";
}

function normalizePhrase(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function levenshtein(left: string, right: string): number {
  if (left === right) return 0;
  if (Math.abs(left.length - right.length) > 2) return 3;
  const rows = left.length + 1;
  const cols = right.length + 1;
  const grid = Array.from({ length: rows }, (_, row) => {
    const line = new Array<number>(cols);
    line[0] = row;
    return line;
  });
  for (let col = 0; col < cols; col += 1) grid[0]![col] = col;
  for (let row = 1; row < rows; row += 1) {
    for (let col = 1; col < cols; col += 1) {
      const cost = left[row - 1] === right[col - 1] ? 0 : 1;
      grid[row]![col] = Math.min(
        grid[row - 1]![col]! + 1,
        grid[row]![col - 1]! + 1,
        grid[row - 1]![col - 1]! + cost,
      );
    }
  }
  return grid[left.length]![right.length]!;
}
