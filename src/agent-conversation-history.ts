import { createHash, randomUUID } from "node:crypto";
import type { InputMessage, Memory, MemoryEntry } from "@plaios/core/domain";

import { memoryUserId, recallForUser, renderContextMemory, selectContextMemories } from "./agent-memory-context.js";
import {
  findMatchingProtocol,
  parseProtocolRemember,
  protocolConfirmation,
  saveProtocol,
} from "./agent-protocols.js";

const CHAT_NAMESPACE = "chat-history";
const HISTORY_LIMIT = 10;
const PROACTIVE_LIMIT = 5;
const PROACTIVE_WINDOW_MS = 6 * 60 * 60 * 1_000;

// Keep guests and anonymous sessions outside the graph namespace of any authenticated user.
function historyUser(message: InputMessage): string | undefined {
  if (!message.sessionId?.trim()) return;

  const userId = memoryUserId(message);

  if (userId) return userId;

  const guest = Boolean(message.guest || message.metadata?.guest);
  const scope = JSON.stringify([guest, message.channel, message.sessionId, message.userId]);

  return "plaios-session:" + createHash("sha256").update(scope).digest("base64url");
}

export class ConversationHistory {
  private readonly recalled = new WeakMap<InputMessage, readonly MemoryEntry[]>();

  constructor(private readonly memory: Memory) {}

  async contextualize(message: InputMessage): Promise<InputMessage> {
    const userId = memoryUserId(message);
    const guest = Boolean(message.guest || message.metadata?.guest);
    const currentText = guest ? message.text : lastUserUtterance(originalText(message));
    const [history, memories] = await Promise.all([
      this.loadHistory(message),
      selectContextMemories(this.memory, message, currentText),
    ]);
    const incoming = guest ? [] : incomingConversationHistory(message);
    const transcript = guest ? [] : previousTranscriptTurns(originalText(message));
    const stored = history.map((entry) => ({
      role: String(entry.metadata?.role ?? "message"),
      content: renderContent(entry.content),
    }));
    const conversationHistory = (transcript.length ? transcript : incoming.length ? incoming : stored)
      .slice(-HISTORY_LIMIT);

    const remembered = userId ? parseProtocolRemember(currentText) : undefined;

    if (remembered) await saveProtocol(this.memory, userId, remembered);

    const matched = userId && !remembered
      ? await findMatchingProtocol(this.memory, userId, currentText)
      : undefined;

    // Keep an upstream protocolTrigger, which disables the direct-read shortcut.
    const metadata = { ...message.metadata };
    delete metadata.protocolRemembered;
    delete metadata.protocolConfirmation;

    const contextualized: InputMessage = {
      ...message,
      text: buildContext(message.text, conversationHistory, memories, message.createdAt),
      metadata: {
        ...metadata,
        originalText: matched?.expansion ?? currentText,
        conversationHistory,
        historyEntries: conversationHistory.length,
        memoryEntries: memories.length,
        ...(remembered ? {
          protocolRemembered: true,
          protocolTrigger: remembered.trigger,
          protocolConfirmation: protocolConfirmation(remembered),
        } : {}),
        ...(matched ? { protocolTrigger: matched.trigger } : {}),
      },
    };

    // The runtime stores the enriched input and later replies to the original message.
    if (memories.length) {
      this.recalled.set(message, memories);
      this.recalled.set(contextualized, memories);
    }

    return contextualized;
  }

  async rememberUser(message: InputMessage): Promise<void> {
    await this.rememberTurn(message, "user", originalText(message));
  }

  async rememberAssistant(message: InputMessage, content: string): Promise<void> {
    await this.rememberTurn(message, "assistant", content);
  }

  private async rememberTurn(message: InputMessage, role: "user" | "assistant", content: string): Promise<void> {
    const userId = historyUser(message);

    if (!userId) return;

    const id = `chat-${role}-${randomUUID()}`;

    await this.memory.remember({
      id,
      kind: "working",
      content,
      createdAt: role === "user" ? message.createdAt : new Date(),
      userId,
      sessionId: message.sessionId,
      metadata: {
        namespace: CHAT_NAMESPACE,
        role,
        channel: message.channel,
        sourceMessageId: message.id,
        ...proactiveFlag(message),
      },
    });

    const memory = this.memory;
    const entries = this.recalled.get(message);

    const associate = memory.associate?.bind(memory);
    if (!entries || !associate) return;

    await Promise.all(entries.filter((entry) => entry.userId === userId).map((entry, rank) => associate({
      userId,
      sourceId: id,
      targetId: entry.id,
      type: "retrieved-context",
      metadata: { rank, score: entry.metadata?.graphScore },
    })));
  }

  async clear(sessionId: string, userId?: string): Promise<number> {
    if (!sessionId?.trim() || !memoryUserId({ userId })) return 0;

    return this.memory.clear({
      userId,
      sessionId,
      kinds: ["working"],
      metadata: { namespace: CHAT_NAMESPACE },
    });
  }

  private async loadHistory(message: InputMessage): Promise<MemoryEntry[]> {
    const userId = historyUser(message);

    if (!userId) return [];

    const [entries, proactive] = await Promise.all([
      recallForUser(this.memory, userId, {
        sessionId: message.sessionId,
        kinds: ["working"],
        // No channel: a voice chat can go on in writing, and it is still one conversation.
        metadata: { namespace: CHAT_NAMESPACE },
        limit: HISTORY_LIMIT,
        order: "newest",
      }),
      this.loadProactive(message),
    ]);
    const ids = new Set(entries.map(({ id }) => id));

    return [...entries, ...proactive.filter(({ id }) => !ids.has(id))]
      .sort((left, right) => timeOf(left) - timeOf(right))
      .slice(-HISTORY_LIMIT);
  }

  // A reply to a proactive question often lands in another session.
  private async loadProactive(message: InputMessage): Promise<readonly MemoryEntry[]> {
    const userId = memoryUserId(message);

    if (!userId || message.metadata?.proactive === true) return [];

    const since = message.createdAt.getTime() - PROACTIVE_WINDOW_MS;
    const entries = await recallForUser(this.memory, userId, {
      kinds: ["working"],
      metadata: { namespace: CHAT_NAMESPACE, role: "assistant", proactive: true },
      limit: PROACTIVE_LIMIT,
      order: "newest",
    });

    return entries.filter((entry) => entry.sessionId !== message.sessionId && timeOf(entry) >= since);
  }
}

function incomingConversationHistory(
  message: InputMessage,
): Array<{ role: string; content: string }> {
  const value = message.metadata?.conversationHistory;
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const role = "role" in entry && typeof entry.role === "string" ? entry.role : "";
    const content = "content" in entry && typeof entry.content === "string" ? entry.content : "";
    return role && content ? [{ role, content }] : [];
  });
}

function proactiveFlag(message: InputMessage): { proactive?: true } {
  return message.metadata?.proactive === true ? { proactive: true } : {};
}

function timeOf(entry: MemoryEntry): number {
  return new Date(entry.createdAt).getTime();
}

function originalText(message: InputMessage): string {
  return typeof message.metadata?.originalText === "string" &&
      message.metadata.originalText.trim()
    ? message.metadata.originalText
    : message.text;
}

function lastUserUtterance(text: string): string {
  const turns = parseTranscriptTurns(text);
  const lastUser = [...turns].reverse().find((turn) => turn.role === "user");
  return lastUser?.content ?? text.trim();
}

function previousTranscriptTurns(text: string): Array<{ role: string; content: string }> {
  const turns = parseTranscriptTurns(text);
  if (turns.length === 0) return [];
  let lastUserIndex = -1;
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    if (turns[index]?.role === "user") {
      lastUserIndex = index;
      break;
    }
  }
  return lastUserIndex > 0 ? turns.slice(0, lastUserIndex) : [];
}

function parseTranscriptTurns(text: string): Array<{ role: string; content: string }> {
  const trimmed = text.trim();
  if (!/(?:^|\n)(?:USER|ASSISTANT|SYSTEM):/i.test(trimmed)) return [];
  return trimmed
    .split(/\n(?=(?:USER|ASSISTANT|SYSTEM):)/i)
    .flatMap((block) => {
      const match = block.match(/^(USER|ASSISTANT|SYSTEM):\s*([\s\S]*)$/i);
      if (!match) return [];
      const content = match[2]!.trim();
      if (!content) return [];
      return [{ role: match[1]!.toLowerCase(), content }];
    });
}

function buildContext(
  request: string,
  history: Array<{ role: string; content: string }>,
  memories: readonly MemoryEntry[],
  currentDate: Date,
): string {
  if (history.length === 0 && memories.length === 0) return request;

  const sections: string[] = [];
  if (memories.length > 0) {
    sections.push(
      `Relevant memory (currentDate: ${currentDate.toISOString()}):\n` +
        memories.map(renderContextMemory).join("\n"),
    );
  }
  if (history.length > 0) {
    sections.push(
      "Conversation history:\n" +
        history.map((entry) => `${entry.role.toUpperCase()}: ${entry.content}`).join("\n"),
    );
  }
  sections.push(`Current request:\n${request}`);
  return sections.join("\n\n");
}

function renderContent(content: unknown): string {
  return typeof content === "string" ? content : JSON.stringify(content);
}
