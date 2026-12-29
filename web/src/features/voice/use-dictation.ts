import { useEffect, useRef, useState } from "react";

interface Recognition {
  lang: string;
  interimResults: boolean;
  processLocally?: boolean;
  onresult(event: { results: SpeechRecognitionResultList }): void;
  onerror(event: { error: string }): void;
  onend(): void;
  start(): void;
  stop(): void;
  abort(): void;
}

interface Recognizer {
  new (): Recognition;
  available?(options: { langs: string[]; processLocally: true }): Promise<string>;
}

const LANG = "it-IT";
const { SpeechRecognition, webkitSpeechRecognition } = globalThis as { SpeechRecognition?: Recognizer; webkitSpeechRecognition?: Recognizer };
const Recognizer = SpeechRecognition ?? webkitSpeechRecognition;

const ERRORS: Record<string, string> = {
  "not-allowed": "Il microfono è bloccato. Consentilo dalle impostazioni del browser.",
  "service-not-allowed": "Questo browser non permette la dettatura.",
  "audio-capture": "Non trovo un microfono.",
  "no-speech": "Non ho sentito niente. Riprova quando vuoi.",
  network: "Il servizio di dettatura non risponde.",
  "language-not-supported": "Questo browser non capisce l’italiano.",
};

/** One sentence at a time, written by the browser. */
export function useDictation(onSentence: (text: string) => void) {
  const [isListening, setListening] = useState(false);
  const [words, setWords] = useState("");
  const [error, setError] = useState<string>();
  const active = useRef<Recognition>(undefined);
  const latest = useRef(onSentence);
  latest.current = onSentence;

  const stop = () => {
    active.current?.abort();
    active.current = undefined;
    setListening(false);
  };
  useEffect(() => stop, []);

  const start = async () => {
    if (!Recognizer || active.current) return;

    const recognition = new Recognizer();
    active.current = recognition;
    setWords("");
    setError(undefined);
    setListening(true);

    // When the language is on this device the voice never leaves it.
    const local = await Recognizer.available?.({ langs: [LANG], processLocally: true }).catch(() => undefined);
    if (active.current !== recognition) return;

    recognition.lang = LANG;
    recognition.interimResults = true;
    if (local === "available") recognition.processLocally = true;

    recognition.onresult = ({ results }) => {
      if (active.current !== recognition) return;

      const text = Array.from(results, ([best]) => best?.transcript).join(" ").trim();
      setWords(text);
      if (!text || !results[results.length - 1]?.isFinal) return;

      stop();
      latest.current(text);
    };
    recognition.onerror = ({ error: code }) => {
      if (active.current !== recognition) return;

      stop();
      setError(ERRORS[code] ?? "La dettatura si è interrotta.");
    };
    recognition.onend = () => {
      if (active.current !== recognition) return;

      stop();
      setError(ERRORS["no-speech"]);
    };
    recognition.start();
  };

  return { isSupported: Recognizer !== undefined, isListening, words, error, start, stop };
}
