import assert from "node:assert/strict";
import test from "node:test";

import { askedGuesses, completionOf, guessesFor, habit, plain, vocabularyOf, type Guess } from "../web/src/features/chat/predictor.js";

const now = new Date(2026, 11, 29, 9, 0);
const daysAgo = (days: number, hour = 9) => new Date(2026, 11, 29 - days, hour).toISOString();
const sources: Guess[] = [
  { text: "Dammi tre idee per i video", why: "di solito verso le 09:00", kind: "due" },
  { text: "Accendi la luce in cucina", why: "chiesto 5 volte", kind: "asked" },
  { text: "Riassumi le email di oggi", why: "chiesto 4 volte", kind: "asked" },
  { text: "Apri Liste", why: "app", kind: "app", target: "lists" },
];

test("plain ignores case, accents and curly quotes but keeps every position", () => {
  assert.equal(plain("Perché l’età"), "perche l'eta");
  assert.equal(plain("Perché").length, "Perché".length);
});

test("with nothing typed the moment comes first and apps stay out", () => {
  assert.deepEqual(guessesFor("", sources).map(({ kind }) => kind), ["due", "asked", "asked"]);
});

test("the same beginning wins over the same words", () => {
  const more: Guess[] = [{ text: "Spegni la luce", why: "", kind: "asked" }, { text: "La luce del salotto", why: "", kind: "asked" }];

  assert.deepEqual(guessesFor("la lu", more).map(({ text }) => text), ["La luce del salotto", "Spegni la luce"]);
  assert.deepEqual(guessesFor("email oggi", sources).map(({ text }) => text), ["Riassumi le email di oggi"]);
  assert.deepEqual(guessesFor("lis", sources).map(({ target }) => target), ["lists"]);
  assert.deepEqual(guessesFor("oggi email", sources), []);
});

test("a finished sentence is not suggested again", () => {
  assert.deepEqual(guessesFor("accendi la luce in cucina", sources), []);
});

test("the ghost continues the sentence, then the word", () => {
  const words = vocabularyOf([{ text: "Controlla il calendario di Giulia", at: [daysAgo(1), daysAgo(2)] }], ["Creator Studio"]);

  assert.equal(completionOf("accendi la", sources[1], words), " luce in cucina");
  assert.equal(completionOf("Sposta sul cal", undefined, words), "endario");
  assert.equal(completionOf("Sposta c", undefined, words), "");
  assert.equal(completionOf("Scrivi a ", undefined, words), "");
});

test("habits weigh how often, how recently and at what hour", () => {
  const often = { text: "a", at: [daysAgo(3, 20), daysAgo(4, 20), daysAgo(5, 20)] };
  const once = { text: "b", at: [daysAgo(3, 20)] };

  assert.ok(habit(often, now) > habit(once, now));
  assert.ok(habit({ text: "c", at: [daysAgo(3, 9)] }, now) > habit(once, now));
  assert.ok(habit(once, now) > habit({ text: "d", at: [daysAgo(90, 20)] }, now));
  assert.deepEqual(askedGuesses([once, often], now).map(({ why }) => why), ["chiesto 3 volte", "chiesto il 26 dicembre"]);
  assert.equal(askedGuesses([{ text: "e", at: [daysAgo(1)] }], now)[0]?.why, "chiesto ieri");
});
