import type { CanvasEntry } from "@plaios/core/domain";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import { postJson, requestJson } from "../../shared/api.js";
import type { PastQuestionDto } from "../../shared/types.js";
import type { AgentEntry } from "../agents/agents-model.js";
import type { App } from "../apps/apps-model.js";
import { clock, dueSuggestions } from "../canvas/moment.js";
import { askedGuesses, vocabularyOf, type Guess } from "./predictor.js";

const HIDDEN_KEY = "plaios.ask.hidden";
const HIDDEN_MAX = 200;

export interface Predictions {
  guesses: Guess[];
  words: string[];
  /** The owner does not want to see this one again. */
  forget(guess: Guess): void;
}

/** Everything the composer can suggest: habits for this hour, past questions, and the names of agents and apps to open. */
export function usePredictions(agents: readonly AgentEntry[], apps: readonly App[]): Predictions {
  const client = useQueryClient();
  const [hidden, setHidden] = useState(readHidden);
  const due = useQuery({
    queryKey: ["canvas"],
    queryFn: ({ signal }) => requestJson<CanvasEntry[]>("/api/canvas", { signal }),
    refetchInterval: 5 * 60_000,
    retry: 1,
  });
  const asked = useQuery({
    queryKey: ["questions"],
    queryFn: ({ signal }) => requestJson<PastQuestionDto[]>("/api/conversations/questions", { signal }),
    staleTime: 5 * 60_000,
    retry: 1,
  });

  const words = useMemo(
    () => vocabularyOf(asked.data ?? [], apps.map(({ title }) => title)),
    [asked.data, apps],
  );
  const guesses = useMemo(() => {
    const now = new Date();
    const sources: Guess[] = [
      ...dueSuggestions(due.data ?? [], now).map(({ suggestion, localMinute }): Guess => ({
        text: suggestion.prompt,
        why: `di solito verso le ${clock(localMinute)}`,
        kind: "due",
        target: JSON.stringify({ instanceId: suggestion.instanceId, id: suggestion.id }),
      })),
      ...askedGuesses(asked.data ?? [], now),
      ...agents.map(({ id, title, state }): Guess => ({
        text: `Apri ${title}`,
        why: state === "work" ? "al lavoro" : state === "wait" ? "aspetta te" : "agente",
        kind: "agent",
        target: id,
      })),
      ...apps.map(({ title, component }): Guess => ({ text: `Apri ${title}`, why: "app", kind: "app", target: component.instanceId })),
    ];

    return sources.filter(({ text }) => !hidden.includes(text));
  }, [due.data, asked.data, agents, apps, hidden]);

  const forget = (guess: Guess) => {
    const next = [...hidden, guess.text].slice(-HIDDEN_MAX);
    setHidden(next);
    try {
      localStorage.setItem(HIDDEN_KEY, JSON.stringify(next));
    } catch {
      // Private browsing may disable storage. It stays hidden until the page closes.
    }

    // The plugin that noticed the habit should stop proposing it everywhere.
    if (guess.kind !== "due" || !guess.target) return;
    void postJson("/api/canvas/dismiss", JSON.parse(guess.target))
      .then(() => client.invalidateQueries({ queryKey: ["canvas"] }))
      .catch(() => undefined);
  };

  return { guesses, words, forget };
}

function readHidden(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((text) => typeof text === "string") : [];
  } catch {
    return [];
  }
}
