/** Where a suggestion comes from decides its picture and whether it can be forgotten. */
export type GuessKind = "due" | "asked" | "app" | "agent";

export interface Guess {
  text: string;
  /** The short reason next to it: "chiesto 6 volte", "app". */
  why: string;
  kind: GuessKind;
  /** The app or the agent it opens. */
  target?: string;
}

export interface PastQuestion { text: string; at: readonly string[] }

const MAX_GUESSES = 5;
const DAY_MS = 86_400_000;
/** A question asked a month ago counts about a third of one asked today. */
const FADE_DAYS = 30;

/** Lowercase, without accents or curly quotes, so what is typed quickly still matches. Keeps the length of the text. */
export function plain(text: string): string {
  return [...text.normalize("NFC")]
    .map((char) => char.normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/[’‘]/g, "'").toLowerCase())
    .map((char, index) => char.length === 1 ? char : [...text.normalize("NFC")][index]!)
    .join("");
}

/** How likely a past question is now: often asked, recently, and at this hour or on this day of the week. */
export function habit({ at }: PastQuestion, now: Date): number {
  return at.reduce((sum, time) => {
    const then = new Date(time);
    const age = Math.max(0, now.getTime() - then.getTime()) / DAY_MS;
    const hours = Math.abs(then.getHours() - now.getHours());
    const sameHour = Math.min(hours, 24 - hours) <= 1;
    const sameDay = then.getDay() === now.getDay();

    return sum + Math.exp(-age / FADE_DAYS) * (1 + (sameHour ? 1 : 0) + (sameDay ? 0.4 : 0));
  }, 0);
}

export function askedGuesses(questions: readonly PastQuestion[], now: Date): Guess[] {
  return questions
    .filter(({ text }) => text.length <= 160 && !text.includes("\n"))
    .map((question) => ({ question, score: habit(question, now) }))
    .sort((a, b) => b.score - a.score)
    .map(({ question }) => ({ text: question.text, why: whyAsked(question.at, now), kind: "asked" }));
}

function whyAsked(at: readonly string[], now: Date): string {
  if (at.length > 1) return `chiesto ${at.length} volte`;

  const then = new Date(at[0] ?? now);
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (then.getTime() >= midnight) return "chiesto oggi";
  if (then.getTime() >= midnight - DAY_MS) return "chiesto ieri";

  return `chiesto il ${then.toLocaleDateString("it-IT", { day: "numeric", month: "long" })}`;
}

/**
 * With nothing typed: what the moment suggests, then the strongest habits.
 * Otherwise whatever continues the words already there: same beginning first, then the same words in order.
 */
export function guessesFor(typed: string, sources: readonly Guess[]): Guess[] {
  const query = plain(typed.trim());
  const seen = new Set<string>();
  const found: { guess: Guess; score: number }[] = [];

  for (const guess of sources) {
    const line = plain(guess.text);
    const score = query ? matches(line, plain(typed), query, guess.kind) : guess.kind === "due" || guess.kind === "asked" ? 1 : 0;
    if (!score || seen.has(line)) continue;

    seen.add(line);
    found.push({ guess, score });
  }

  // Sources arrive in order of likelihood, and the sort keeps it among equals.
  return found.sort((a, b) => b.score - a.score).slice(0, MAX_GUESSES).map(({ guess }) => guess);
}

function matches(line: string, typed: string, query: string, kind: GuessKind): number {
  if (line === query) return 0;
  if (line.startsWith(typed)) return 3;

  const parts = line.split(/[\s']+/);
  let from = 0;
  const inOrder = query.split(/[\s']+/).every((word) => {
    const at = parts.findIndex((part, index) => index >= from && part.startsWith(word));
    from = at + 1;

    return at >= 0;
  });
  if (!inOrder) return 0;

  return kind === "app" || kind === "agent" ? 1 : 2;
}

/** Every word used before, the most frequent first: completes a sentence nobody wrote yet. */
export function vocabularyOf(questions: readonly PastQuestion[], names: readonly string[]): string[] {
  const counts = new Map<string, number>();
  const add = (text: string, times: number) => {
    for (const word of text.split(/[\s.,;:!?"“”()/]+/)) {
      if (word.length > 3) counts.set(word, (counts.get(word) ?? 0) + times);
    }
  };
  for (const { text, at } of questions) add(text, at.length);
  for (const name of names) add(name, 1);

  return [...counts].sort((a, b) => b[1] - a[1]).map(([word]) => word);
}

/** The grey text after the cursor: the rest of the best guess, or the rest of the word being typed. */
export function completionOf(typed: string, best: Guess | undefined, words: readonly string[]): string {
  if (typed.includes("\n")) return "";
  if (best && plain(best.text).startsWith(plain(typed))) return best.text.slice(typed.length);

  const start = /[^\s'’]*$/.exec(typed)![0];
  if (start.length < 2) return "";

  const word = words.find((item) => item.length > start.length && plain(item).startsWith(plain(start)));

  return word?.slice(start.length) ?? "";
}
