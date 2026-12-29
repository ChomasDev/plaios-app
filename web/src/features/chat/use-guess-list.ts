import { useState } from "react";

import { completionOf, guessesFor, plain, type Guess } from "./predictor.js";
import type { Predictions } from "./use-predictions.js";

/** The list over the composer: what is in it, which row the arrows are on, and the grey text that continues the sentence. */
export function useGuessList(draft: string, setDraft: (text: string) => void, { guesses, words }: Pick<Predictions, "guesses" | "words">, options: { atStart: boolean }) {
  const [isOpen, setOpen] = useState(false);
  /** While the arrows move, the field shows the chosen row and `typed` keeps what was written. */
  const [picked, setPicked] = useState<{ index: number; typed: string }>();
  const typed = picked?.typed ?? draft;
  const rows = typed.trim() || options.atStart ? guessesFor(typed, guesses) : [];
  const ghost = picked || !(typed || options.atStart) ? "" : completionOf(typed, rows[0], words);

  const change = (text: string) => {
    setPicked(undefined);
    setOpen(true);
    setDraft(text);
  };

  const close = () => {
    if (picked) setDraft(picked.typed);
    setPicked(undefined);
    setOpen(false);
  };

  const reset = () => {
    setPicked(undefined);
    setOpen(false);
    setDraft("");
  };

  const move = (step: 1 | -1) => {
    if (!rows.length) return;

    setOpen(true);
    const from = picked?.index ?? -1;
    // One place before the first row is the text as it was written.
    const next = (from + 1 + step + rows.length + 1) % (rows.length + 1) - 1;
    setPicked(next < 0 ? undefined : { index: next, typed });
    setDraft(next < 0 ? typed : rows[next]!.text);
  };

  const accept = (): boolean => {
    if (!ghost) return false;

    // The suggestion brings its own capitals and accents.
    const whole = rows[0] && plain(rows[0].text).startsWith(plain(typed)) ? rows[0].text : typed + ghost;
    change(whole);

    return true;
  };

  /** The row the text stands for: the one under the arrows, or one written out in full. */
  const chosen = (): Guess | undefined => picked
    ? rows[picked.index]
    : guesses.find(({ kind, text }) => (kind === "app" || kind === "agent") && plain(text) === plain(draft.trim()));

  return { isOpen: isOpen && rows.length > 0, open: () => setOpen(true), rows, typed, ghost, pickedIndex: picked?.index, change, close, reset, move, accept, chosen };
}
