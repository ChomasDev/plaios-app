import { useEffect, useRef } from "react";

const ASK_EVENT = "plaios:ask";

/** Starts an agent from a view that does not hold the chat, such as the canvas. */
export function askInChat(text: string): void {
  window.dispatchEvent(new CustomEvent<string>(ASK_EVENT, { detail: text }));
}

export function useAskInChat(onAsk: (text: string) => void): void {
  const latest = useRef(onAsk);
  latest.current = onAsk;
  useEffect(() => {
    const listener = (event: Event) => latest.current((event as CustomEvent<string>).detail);
    window.addEventListener(ASK_EVENT, listener);

    return () => window.removeEventListener(ASK_EVENT, listener);
  }, []);
}
