export interface Area { width: number; height: number }
export interface Place extends Area { x: number; y: number }

export const MIN: Area = { width: 260, height: 140 };
const EDGE = 8;
/** Below the header, so a window never hides the way out. */
const TOP = 56;

/** Keeps a window whole inside the screen; a screen smaller than the window makes it smaller. */
export function fit(place: Place, screen: Area): Place {
  const width = clamp(place.width, MIN.width, screen.width - EDGE * 2);
  const height = clamp(place.height, MIN.height, screen.height - TOP - EDGE);

  return {
    width,
    height,
    x: clamp(place.x, EDGE, screen.width - width - EDGE),
    y: clamp(place.y, TOP, screen.height - height - EDGE),
  };
}

/** Above the composer and the voice button. */
const BOTTOM = 104;

/** Small panels wait on the right: at the bottom, or under the header. */
export function panelPlace(size: Area, screen: Area, side: "top" | "bottom" = "bottom"): Place {
  return fit({
    ...size,
    x: screen.width - size.width - 24,
    y: side === "top" ? TOP + EDGE : screen.height - size.height - BOTTOM,
  }, screen);
}

/** Apps open in the middle, clear of the panels, each a step away from the one before. */
export function pagePlace(size: Area, screen: Area, step = 0): Place {
  const offset = (step % 5) * 28;

  return fit({
    ...size,
    x: (screen.width - size.width) / 2 - offset,
    y: (TOP + screen.height - BOTTOM - size.height) / 2 - offset,
  }, screen);
}

/** The whole screen under the header. */
export function fullPlace(screen: Area): Place {
  return fit({ x: EDGE, y: TOP, width: screen.width, height: screen.height }, screen);
}

export function moved(start: Place, dx: number, dy: number, screen: Area): Place {
  return fit({ ...start, x: start.x + dx, y: start.y + dy }, screen);
}

export function resized(start: Place, dx: number, dy: number, screen: Area): Place {
  const width = clamp(start.width + dx, MIN.width, screen.width - start.x - EDGE);
  const height = clamp(start.height + dy, MIN.height, screen.height - start.y - EDGE);

  return { ...start, width, height };
}

/** When the limits cross, on a very small screen, the lower one wins. */
function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(value, high));
}
