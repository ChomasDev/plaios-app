import { useEffect, useState } from "react";

/** The time, again and again while `live`. */
export function useNow(live = true, everyMs = 1_000): number {
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (!live) return;

    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), everyMs);

    return () => clearInterval(timer);
  }, [live, everyMs]);

  return now;
}
