import { useLayoutEffect, useRef } from "react";
import { arrange, arrangeWindow, type Layout, type Point } from "./layout.js";
import { emit, retract } from "./motion.js";

function place(node: HTMLElement, { x, y }: Point) {
  node.style.left = `calc(50% + ${x}px)`;
  node.style.top = `calc(50% + ${y}px)`;
}

function track(field: HTMLElement) {
  const orb = field.querySelector<HTMLElement>(".core")!;
  const departures = field.querySelector<HTMLElement>(".departures")!;
  const stage = field.querySelector<HTMLElement>(".stage")!;
  const canvas = field.querySelector<HTMLCanvasElement>(".trails")!;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let tiles: HTMLElement[] = [];
  let last: Layout | undefined;
  let stop: (() => void) | undefined;
  let geometry = "";

  function position() {
    const area = { width: field.clientWidth, height: field.clientHeight };
    if (!area.width || !area.height) return;
    const pane = tiles.find(tile => tile.classList.contains("appWindow"));
    const windowLayout = pane && arrangeWindow(area, pane.dataset.expanded === "true");
    if (pane && windowLayout) {
      pane.style.width = `${windowLayout.frame.width}px`;
      pane.style.height = `${windowLayout.frame.height}px`;
      pane.style.setProperty("--bar", `${windowLayout.bar}px`);
      pane.dataset.stacked = String(windowLayout.bar > 0);
    }
    const layout = windowLayout ?? arrange(area, tiles.map(tile => ({
      width: tile.offsetWidth, height: tile.offsetHeight,
    })));
    last = layout;

    field.dataset.dock = String(!!layout.dock);
    orb.style.width = `${layout.diameter}px`;
    place(orb, layout.origin);
    const destinations = [];

    for (const [index, tile] of tiles.entries()) {
      const to = layout.positions[index];
      if (to) place(tile, to);

      const fresh = !tile.hasAttribute("data-placed");
      if (fresh) {
        tile.setAttribute("data-placed", "");
        tile.style.setProperty("--phase", `-${index * 1.53}s`);
      }
      if (to) destinations.push({ tile, to, fresh });
    }

    const next = JSON.stringify([area, layout]);
    if (next === geometry && !destinations.some(item => item.fresh)) return;

    geometry = next;
    stop?.();
    stop = undefined;
    if (!pane && destinations.length && !reduced.matches) {
      stop = emit(canvas, area, orb, layout.origin, destinations);
    }
  }

  const sizeObserver = new ResizeObserver(position);

  function syncTiles() {
    // OpenUI can insert several components in one turn. Ignore edits within an
    // existing widget, such as a slider change, when deciding what to launch.
    const next = Array.from(stage.querySelectorAll<HTMLElement>(".float"));
    if (tiles.length === next.length && tiles.every((tile, i) => tile === next[i])) return;
    const openingWindow = next.some(tile => tile.classList.contains("appWindow"));
    if (last && !openingWindow && !last.dock && !reduced.matches) {
      retract(departures, last, tiles, next);
    }
    for (const tile of tiles) if (!next.includes(tile)) sizeObserver.unobserve(tile);
    for (const tile of next) if (!tiles.includes(tile)) sizeObserver.observe(tile);
    stage.scrollLeft = 0;
    tiles = next;
    position();
  }

  const observer = new MutationObserver(records => {
    syncTiles();
    if (records.some(record => record.type === "attributes")) position();
  });
  observer.observe(stage, { childList: true, subtree: true, attributeFilter: ["data-expanded"] });
  sizeObserver.observe(field);
  position();
  syncTiles();

  function motionChanged() {
    geometry = "";
    departures.replaceChildren();
    position();
  }

  reduced.addEventListener("change", motionChanged);
  return () => {
    stop?.();
    departures.replaceChildren();
    reduced.removeEventListener("change", motionChanged);
    sizeObserver.disconnect();
    observer.disconnect();
  };
}

export function useFloatingLayout() {
  const field = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (field.current) return track(field.current);
  }, []);

  return field;
}
