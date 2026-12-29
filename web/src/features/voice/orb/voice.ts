import { useEffect, useRef, useState } from "react";

import { microphone, quiet, type Signal } from "./audio.js";

interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  processLocally?: boolean;
  onstart: () => void;
  onresult: (event: { results: SpeechRecognitionResultList }) => void;
  onend: () => void;
  onerror: (event: { error: string }) => void;
  start(track: MediaStreamTrack): void;
  abort(): void;
  stop(): void;
}

interface Recognizer {
  new (): Recognition;
  available?(options: { langs: string[]; processLocally: true }): Promise<string>;
}

const browser = window as Window & {
  SpeechRecognition?: Recognizer;
  webkitSpeechRecognition?: Recognizer;
};

const RecognitionApi = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
const lang = "it-IT";
const isEmbedded = window.self !== window.top;
const policy = (document as Document & { featurePolicy?: { allowsFeature(name: string): boolean } }).featurePolicy;
const microphoneAllowed = !isEmbedded || policy?.allowsFeature("microphone") === true;
const supported = window.isSecureContext && microphoneAllowed
  && typeof navigator.mediaDevices?.getUserMedia === "function" && typeof window.AudioContext === "function";
const canDictate = supported && Boolean(RecognitionApi);

type Mode = "idle" | "choose" | "starting" | "listening" | "meter" | "example" | "error";

const errors: Record<string, string> = {
  "not-allowed": "Il microfono è bloccato. Puoi usare la dettatura della tastiera.",
  "service-not-allowed": "La dettatura non è disponibile. Puoi ancora provare il blob.",
  "audio-capture": "Non trovo un microfono disponibile.",
  "no-speech": "Non ho sentito una frase. Riprova quando vuoi.",
  network: "Dettatura non raggiungibile. Puoi scrivere la richiesta.",
  "language-not-supported": "Il browser non riconosce la voce in italiano.",
};

export function useVoice(send: (prompt: string) => void, samples?: Record<string, string>) {
  // A user can keep editing an open app while a voice request is in flight.
  const submit = useRef(send);
  submit.current = send;
  const [mode, setMode] = useState<Mode>("idle");
  const [words, setWords] = useState("");
  const [error, setError] = useState("");
  const [local, setLocal] = useState(false);
  const approved = useRef<"local" | "browser" | null>(null);
  const provider = local ? "local" : "browser";
  const active = useRef<Recognition | null>(null);
  const session = useRef<AbortController | null>(null);
  const audio = useRef<Signal | null>(null);
  const timeout = useRef(0);

  function release() {
    window.clearTimeout(timeout.current);
    const instance = active.current;
    active.current = null;
    session.current?.abort();
    session.current = null;
    audio.current = null;
    instance?.abort();
  }

  function cancel() {
    release();
    setWords("");
    setMode("idle");
  }

  useEffect(() => {
    function hide() {
      if (document.hidden) cancel();
    }

    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", cancel);

    return () => {
      release();
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", cancel);
    };
  }, []);

  function fail(code: string) {
    release();
    approved.current = null;
    setError(errors[code] ?? "Dettatura interrotta. Riprova o scrivi la richiesta.");
    setMode("error");
  }

  function dictate(track: MediaStreamTrack) {
    if (!RecognitionApi) return;

    const instance = new RecognitionApi();
    active.current = instance;
    instance.lang = lang;
    instance.interimResults = true;
    instance.continuous = false;
    if (local) instance.processLocally = true;

    instance.onstart = () => {
      if (active.current !== instance) return;
      approved.current = provider;
      setMode("listening");
    };

    instance.onresult = ({ results }) => {
      if (active.current !== instance) return;

      const transcript = Array.from(results, result => result[0]?.transcript).join(" ").trim();
      setWords(transcript);
      if (transcript && results[results.length - 1]?.isFinal) submit.current(transcript);
    };

    instance.onend = () => {
      if (active.current !== instance) return;
      active.current = null;
      fail("no-speech");
    };

    instance.onerror = event => {
      if (active.current !== instance) return;
      if (event.error === "language-not-supported") setLocal(false);
      fail(event.error);
    };

    timeout.current = window.setTimeout(() => fail("no-speech"), 30000);
    instance.start(track);
  }

  async function start(transcribe: boolean) {
    if (!supported) return;
    release();
    const controller = new AbortController();
    session.current = controller;
    setWords("");
    setMode("starting");

    try {
      const meter = await microphone(controller.signal);
      if (controller.signal.aborted) return;
      audio.current = meter;
      meter.track.addEventListener("ended", () => fail("audio-capture"), { signal: controller.signal });

      if (transcribe && canDictate) {
        dictate(meter.track);
      } else {
        approved.current = null;
        setMode("meter");
      }
    } catch (reason) {
      if (controller.signal.aborted) return;
      if (reason instanceof DOMException && reason.name === "NotAllowedError") return fail("not-allowed");

      fail(audio.current ? "service-not-allowed" : "audio-capture");
    }
  }

  function open(showOptions = false) {
    if (mode !== "idle") return cancel();
    if (!showOptions && approved.current === provider && canDictate) return void start(true);
    setMode("choose");

    if (!canDictate || !RecognitionApi?.available) return;

    RecognitionApi.available({ langs: [lang], processLocally: true })
      .then(result => setLocal(result === "available"))
      .catch(() => setLocal(false));
  }

  function finish() {
    if (!active.current) return cancel();

    active.current.stop();
    window.clearTimeout(timeout.current);
    if (active.current) timeout.current = window.setTimeout(cancel, 2500);
  }

  function simulate(prompt: string) {
    if (!samples) return;
    const envelope = samples[prompt] ?? Object.values(samples)[0];
    if (!envelope) return;
    release();
    setMode("example");
    const start = performance.now() + 180;
    // Each 40 ms frame contains four 4-bit levels measured from synthetic Italian speech.
    // No recording, permission request or network access for the example.
    audio.current = {
      sample() {
        const offset = 4 * Math.floor((performance.now() - start) / 40);
        if (offset < 0 || offset >= envelope.length) return quiet;
        const read = (band: number) => parseInt(envelope[offset + band], 16) / 15;
        return { volume: read(0), low: read(1), mid: read(2), high: read(3) };
      },
    };

    const parts = prompt.split(" ");
    let index = 0;
    function step() {
      if (index >= parts.length) return submit.current(prompt);

      index += 1;
      setWords(parts.slice(0, index).join(" "));
      const delay = envelope.length * 10 / parts.length + (index === parts.length ? 140 : 0);
      timeout.current = window.setTimeout(step, delay);
    }

    timeout.current = window.setTimeout(step, 180);
  }

  return { mode, words, error, audio, local, supported, isEmbedded, canDictate, open, cancel, finish, start, simulate };
}

