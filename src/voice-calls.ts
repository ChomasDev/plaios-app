import type { Database, DatabaseStructure, MemoryEntry, MemoryQuery } from "@plaios/core/domain";

import type { ChatTurnDto, ConversationDto, ConversationSummaryDto } from "./types.js";

const CHANNELS = ["voice-live", "voice-echo"];
const HISTORY: Pick<MemoryQuery, "kinds" | "order" | "reinforce"> = { kinds: ["working"], order: "newest", reinforce: false };
/** The most a memory scan reads. It counts every channel, so one day the oldest calls are out of its reach. */
const EVERY_LINE = 5_000;
/** Enough for what was said since the page last asked. */
const LATEST_LINES = 250;
const TITLE_LENGTH = 120;

const STRUCTURE: DatabaseStructure = {
  tables: {
    calls: {
      primaryKey: "id",
      columns: {
        id: { type: "string", required: true },
        channel: { type: "string", required: true },
        title: { type: "string", required: true },
        startedAt: { type: "datetime", required: true },
        updatedAt: { type: "datetime", required: true },
        turnCount: { type: "number", required: true },
      },
      indexes: [{ columns: ["updatedAt"] }],
    },
  },
};

interface CallRow extends Record<string, unknown> {
  id: string;
  channel: string;
  title: string;
  startedAt: Date;
  updatedAt: Date;
  turnCount: number;
}

type Recall = (query: MemoryQuery) => Promise<readonly MemoryEntry[]>;

/** The owner's voice chats. Their words stay in memory; the table keeps which calls there were, however old. */
export class VoiceCalls {
  private ready?: { database: Database; init: Promise<void> };
  private hasReadAll = false;

  constructor(private readonly database: () => Database | undefined, private readonly recall: Recall) {}

  async list(): Promise<ConversationSummaryDto[]> {
    const db = await this.db();
    await this.addNewCalls(db);
    const rows = await db.get<CallRow>("calls", { orderBy: [{ field: "updatedAt", direction: "desc" }] });

    return rows.map((row) => ({
      id: row.id,
      channel: row.channel,
      title: row.title,
      startedAt: iso(row.startedAt),
      updatedAt: iso(row.updatedAt),
      turnCount: Number(row.turnCount),
      status: null,
    }));
  }

  async get(id: string): Promise<ConversationDto | undefined> {
    if (!CHANNELS.some((channel) => id.startsWith(`${channel}-`))) return undefined;

    const lines = await this.recall({
      ...HISTORY,
      sessionId: id,
      metadata: { namespace: "chat-history" },
      limit: EVERY_LINE,
    });

    // What was written later in the same conversation is in the chat's own table.
    return callOf(id, lines.filter(({ metadata }) => CHANNELS.includes(String(metadata?.channel))));
  }

  private async addNewCalls(db: Database): Promise<void> {
    const limit = this.hasReadAll ? LATEST_LINES : EVERY_LINE;
    const lines = await Promise.all(CHANNELS.map((channel) => this.recall({
      ...HISTORY,
      metadata: { namespace: "chat-history", channel },
      limit,
    })));
    const latest = new Map<string, number>();

    for (const { sessionId, createdAt } of lines.flat()) {
      if (sessionId) latest.set(sessionId, Math.max(latest.get(sessionId) ?? 0, new Date(createdAt).getTime()));
    }

    for (const [id, at] of latest) {
      const known = await db.get<CallRow>("calls", id);
      if (known && new Date(known.updatedAt).getTime() >= at) continue;

      const call = await this.get(id);
      if (!call) continue;

      await db.set<CallRow>("calls", id, {
        id,
        channel: call.channel!,
        title: call.title,
        startedAt: new Date(call.startedAt),
        updatedAt: new Date(call.updatedAt),
        turnCount: call.turns.length,
      });
    }

    this.hasReadAll = true;
  }

  private async db(): Promise<Database> {
    const database = this.database();
    if (!database) throw new Error("Voice history needs a database component; install one (for example @plaios/sqlite).");

    if (this.ready?.database !== database) this.ready = { database, init: database.init(STRUCTURE) };
    await this.ready.init;

    return database;
  }
}

/** One list, newest first. A call that went on in writing is one conversation. */
export function withCalls(chats: readonly ConversationSummaryDto[], calls: readonly ConversationSummaryDto[]): ConversationSummaryDto[] {
  const written = new Map(chats.map((chat) => [chat.id, chat]));
  const spoken = calls.map((call) => {
    const chat = written.get(call.id);
    if (!chat) return call;

    written.delete(call.id);

    return {
      ...chat,
      channel: call.channel,
      title: call.title,
      startedAt: call.startedAt,
      turnCount: call.turnCount + chat.turnCount,
    };
  });

  return [...written.values(), ...spoken].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

export function continuedCall(call: ConversationDto | undefined, chat: ConversationDto | undefined): ConversationDto | undefined {
  if (!call || !chat) return call ?? chat;

  return { ...call, updatedAt: chat.updatedAt, turns: [...call.turns, ...chat.turns] };
}

function callOf(id: string, entries: readonly MemoryEntry[]): ConversationDto | undefined {
  const lines = entries
    .map(({ content, createdAt, metadata }) => ({
      text: typeof content === "string" ? content.trim() : "",
      at: new Date(createdAt).getTime(),
      isUser: metadata?.role === "user",
      channel: String(metadata?.channel),
    }))
    .filter(({ text }) => text)
    .sort((left, right) => left.at - right.at);
  const [first] = lines;
  const last = lines.at(-1);
  if (!first || !last) return undefined;

  const turns = turnsOf(lines);
  const title = turns.find(({ question }) => question)?.question ?? first.text;

  return {
    id,
    channel: first.channel,
    title: title.slice(0, TITLE_LENGTH),
    startedAt: iso(first.at),
    updatedAt: iso(last.at),
    turns,
  };
}

/** A pause splits what somebody says into several lines, so lines of one speaker in a row belong together. */
function turnsOf(lines: ReadonlyArray<{ text: string; at: number; isUser: boolean }>): ChatTurnDto[] {
  const turns: ChatTurnDto[] = [];

  for (const { text, at, isUser } of lines) {
    const turn = turns.at(-1);

    if (!turn || (isUser && turn.answer)) {
      turns.push({
        id: Math.max(at, (turn?.id ?? 0) + 1),
        question: isUser ? text : "",
        answer: isUser ? "" : text,
        components: [],
        endedAt: iso(at),
      });
      continue;
    }

    if (isUser) turn.question = `${turn.question} ${text}`;
    else turn.answer = [turn.answer, text].filter(Boolean).join("\n\n");
    turn.endedAt = iso(at);
  }

  return turns;
}

function iso(value: Date | string | number): string {
  return new Date(value).toISOString();
}
