import { useEffect, useState } from "react";

import { fit, type Area, type Place } from "./geometry.js";

const screenArea = (): Area => ({ width: window.innerWidth, height: window.innerHeight });

function saved(key: string): Place | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null") as Place | null;
    const complete = value && [value.x, value.y, value.width, value.height].every(Number.isFinite);

    return complete ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Where a window is. It comes back to the same place next time, unless the screen got smaller. */
export function usePlace(id: string, first: (screen: Area) => Place) {
  const key = `plaios.window.${id}`;
  const [screen, setScreen] = useState(screenArea);
  const [place, setPlace] = useState(() => {
    const before = saved(key);

    return before ? fit(before, screen) : first(screen);
  });

  useEffect(() => {
    const onResize = () => {
      setScreen(screenArea());
      setPlace((current) => fit(current, screenArea()));
    };
    window.addEventListener("resize", onResize);

    return () => window.removeEventListener("resize", onResize);
  }, []);

  const save = (next: Place) => {
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Private browsing may disable storage. The window stays where it is until the page closes.
    }
  };

  return { place, screen, setPlace, save };
}
