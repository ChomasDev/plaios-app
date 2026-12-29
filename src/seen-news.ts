import type { Database, DatabaseRecord, HomeEntry } from "@plaios/core/domain";

export const HOST_NAMESPACE = "host";
const TABLE = "seen_news";
/** Components stop offering a piece of news long before this. */
const KEEP_MS = 60 * 24 * 60 * 60_000;

interface SeenRow extends DatabaseRecord { id: string; at: Date }

/** The news the owner has already dismissed, the same in every browser. */
export class SeenNews {
  private ready?: { database: Database; init: Promise<void> };

  /** `database` resolves the runtime's current view; without one, news simply cannot be dismissed. */
  constructor(private readonly database: () => Database | undefined) {}

  get available(): boolean {
    return Boolean(this.database());
  }

  async unseen(entries: readonly HomeEntry[]): Promise<HomeEntry[]> {
    const news = entries.some(({ kind }) => kind === "news");
    const database = news && await this.open();
    if (!database) return [...entries];

    const rows = await database.get<SeenRow>(TABLE);
    const seen = new Set(rows.map(({ id }) => id));

    return entries.filter((entry) => entry.kind !== "news" || !seen.has(keyOf(entry)));
  }

  async add(entry: HomeEntry): Promise<boolean> {
    const database = await this.open();
    if (!database) return false;

    const id = keyOf(entry);
    await database.set<SeenRow>(TABLE, id, { id, at: new Date() });

    const old = (await database.get<SeenRow>(TABLE)).filter(({ at }) => Date.now() - new Date(at).getTime() > KEEP_MS);
    await Promise.all(old.map((row) => database.delete(TABLE, row.id)));

    return true;
  }

  private async open(): Promise<Database | undefined> {
    const database = this.database();
    if (!database) return;

    if (this.ready?.database !== database) {
      this.ready = {
        database,
        init: database.init({
          tables: {
            [TABLE]: {
              primaryKey: "id",
              columns: {
                id: { type: "string", required: true },
                at: { type: "datetime", required: true },
              },
            },
          },
        }),
      };
    }
    await this.ready.init;

    return database;
  }
}

function keyOf({ instanceId, id }: HomeEntry): string {
  return JSON.stringify([instanceId, id]);
}
