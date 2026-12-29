import { useEffect, useRef } from "react";

type Handler = () => void;

const open: { current: Handler }[] = [];

function onKeyDown(event: KeyboardEvent): void {
  if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;

  const last = open.at(-1);
  if (!last) return;

  event.preventDefault();
  last.current();
}

/** Escape closes one thing at a time, the last one opened first. */
export function useEscape(handler: Handler, active = true): void {
  const latest = useRef(handler);
  latest.current = handler;

  useEffect(() => {
    if (!active) return;

    if (!open.length) window.addEventListener("keydown", onKeyDown);
    open.push(latest);

    return () => {
      open.splice(open.indexOf(latest), 1);
      if (!open.length) window.removeEventListener("keydown", onKeyDown);
    };
  }, [active]);
}
