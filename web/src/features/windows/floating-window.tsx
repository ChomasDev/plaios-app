import { cn } from "@plaios/microfrontend";
import { Maximize2, Minimize2, PictureInPicture2, X, type LucideIcon } from "lucide-react";
import {
  createContext, useContext, useEffect, useLayoutEffect, useRef, useState,
  type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode,
} from "react";
import { createPortal } from "react-dom";

import { fullPlace, moved, pagePlace, panelPlace, resized, type Area, type Place } from "./geometry.js";
import { dress, openPopup } from "./popup.js";
import { useEscape } from "./use-escape.js";
import { usePlace } from "./use-place.js";

export interface FloatingWindowProps {
  /** Also the name its place is remembered by. */
  id: string;
  title: string;
  icon?: LucideIcon;
  size: Area;
  /** How many windows are already open, so they do not cover each other. */
  step?: number;
  /** Where a panel shows up the first time. */
  side?: "top" | "bottom";
  /** A page of its own to open in the popup. Without it the popup shows these same children, still running. */
  url?: string;
  /** A new number brings the window to the front. */
  round?: number;
  expanded?: boolean;
  onExpand?(expanded: boolean): void;
  onClose(): void;
  children: ReactNode;
}

const ARROW_STEP = 24;
const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-ARROW_STEP, 0],
  ArrowRight: [ARROW_STEP, 0],
  ArrowUp: [0, -ARROW_STEP],
  ArrowDown: [0, ARROW_STEP],
};
/** Counts up inside the windows' own layers, so it never reaches the menus of the page. */
let front = 0;

/** Where panels are drawn, in front of the apps. Null until it exists, undefined on a page without windows. */
export const PanelLayer = createContext<HTMLElement | null | undefined>(undefined);

/** A small tool of this page, such as the voice. An app opened next to it never covers it. */
export function Panel(props: Omit<FloatingWindowProps, "url" | "step">) {
  const layer = useContext(PanelLayer);
  if (layer === null) return null;

  return layer ? createPortal(<FloatingWindow {...props} />, layer) : <FloatingWindow {...props} />;
}

/** A window over the page: drag it by its title, resize it from its corner, or move it into a browser window of its own. */
export function FloatingWindow({
  id, title, icon: Icon, size, step = 0, side, url, round = 0, expanded = false, onExpand, onClose, children,
}: FloatingWindowProps) {
  const { place, screen, setPlace, save } = usePlace(id, (area) => url ? pagePlace(size, area, step) : panelPlace(size, area, side));
  const [layer, setLayer] = useState(() => front += 1);
  const [dragging, setDragging] = useState(false);
  const { popup, blocked, host, slot, detach } = usePopup(id, title, place, url, onClose);
  const section = useRef<HTMLElement>(null);
  useEscape(onClose, !popup);

  const raise = () => {
    if (layer !== front) setLayer(front += 1);
  };

  useEffect(() => {
    if (round) setLayer(front += 1);
  }, [round]);

  // A click inside an iframe never reaches this page: the page only notices that it lost the focus to it.
  useEffect(() => {
    const onBlur = () => {
      if (section.current?.contains(document.activeElement)) raise();
    };
    window.addEventListener("blur", onBlur);

    return () => window.removeEventListener("blur", onBlur);
  });

  const drag = (event: ReactPointerEvent<HTMLElement>, change: typeof moved) => {
    if (event.button !== 0 || (event.target as Element).closest("[data-window-action]")) return;

    const handle = event.currentTarget;
    const start = { x: event.clientX, y: event.clientY, place };
    let latest = place;
    const onMove = (next: PointerEvent) => {
      latest = change(start.place, next.clientX - start.x, next.clientY - start.y, screen);
      setPlace(latest);
    };
    const onEnd = () => {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("lostpointercapture", onEnd);
      setDragging(false);
      if (latest !== start.place) save(latest);
    };

    handle.setPointerCapture(event.pointerId);
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("lostpointercapture", onEnd);
    setDragging(true);
  };

  const onArrow = (event: KeyboardEvent) => {
    const arrow = ARROWS[event.key];
    if (!arrow) return;

    event.preventDefault();
    const next = (event.shiftKey ? resized : moved)(place, ...arrow, screen);
    setPlace(next);
    save(next);
  };

  const { x, y, width, height } = expanded ? fullPlace(screen) : place;

  // Never returned early for a popup: at another place in the tree the content would start again, and a call would end.
  return <section
    ref={section}
    aria-label={title}
    onPointerDownCapture={raise}
    onFocusCapture={raise}
    style={{ left: x, top: y, width, height, zIndex: layer }}
    className={cn("floating-window fixed flex flex-col overflow-hidden rounded-[22px] border bg-popover text-popover-foreground", dragging && "select-none [&_iframe]:pointer-events-none", popup && "hidden")}
  >
    <header
      onPointerDown={expanded ? undefined : (event) => drag(event, moved)}
      onDoubleClick={() => onExpand?.(!expanded)}
      className={cn("flex shrink-0 touch-none items-center gap-0.5 py-2 pr-2 pl-2", !expanded && (dragging ? "cursor-grabbing" : "cursor-grab"))}
    >
      <button
        type="button"
        onKeyDown={expanded ? undefined : onArrow}
        title={expanded ? undefined : "Trascina per spostare. Con la tastiera: frecce, o Maiusc e frecce per ridimensionare"}
        aria-label={`Sposta ${title}`}
        className="flex min-w-0 flex-1 cursor-[inherit] items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left font-semibold tracking-[-0.01em]"
      >
        {Icon ? <Icon className="size-[18px] shrink-0 text-primary" /> : null}
        <span className="truncate">{title}</span>
      </button>
      <WindowButton label="Apri in una finestra" icon={PictureInPicture2} onClick={detach} className="pointer-coarse:hidden" />
      {onExpand ? <WindowButton label={expanded ? "Riduci" : "Ingrandisci"} icon={expanded ? Minimize2 : Maximize2} onClick={() => onExpand(!expanded)} /> : null}
      <WindowButton label={`Chiudi ${title}`} icon={X} onClick={onClose} />
    </header>
    {blocked ? <p role="alert" className="px-5 pb-2 text-sm text-destructive">Il browser ha bloccato la finestra. Consenti i popup per questo sito e riprova.</p> : null}
    <div ref={slot} className="flex min-h-0 flex-1 flex-col" />
    {createPortal(children, host)}
    {expanded ? null : <div
      aria-hidden="true"
      onPointerDown={(event) => drag(event, resized)}
      className="absolute right-0 bottom-0 size-5 cursor-nwse-resize touch-none"
    />}
  </section>;
}

export function WindowButton({ label, icon: Icon, onClick, className }: { label: string; icon: LucideIcon; onClick(): void; className?: string }) {
  return <button
    type="button"
    data-window-action
    aria-label={label}
    title={label}
    onClick={onClick}
    className={cn("grid size-9 shrink-0 cursor-pointer place-items-center rounded-xl text-muted-foreground transition-colors hover:bg-muted hover:text-foreground", className)}
  ><Icon className="size-[17px]" /></button>;
}

/**
 * The content lives in one element that moves between the page and the popup.
 * React keeps it mounted, so a call, a draft or a scroll position inside survives the move.
 */
function usePopup(id: string, title: string, place: Place, url: string | undefined, onClose: () => void) {
  const [popup, setPopup] = useState<Window>();
  const [blocked, setBlocked] = useState(false);
  const slot = useRef<HTMLDivElement>(null);
  const [host] = useState(() => {
    const element = document.createElement("div");
    element.className = "flex min-h-0 flex-1 flex-col overflow-auto overscroll-contain";

    return element;
  });

  useLayoutEffect(() => {
    if (!popup) {
      slot.current?.append(host);
      return;
    }

    const undress = dress(popup, title);
    popup.document.body.className = "flex h-svh flex-col bg-popover text-popover-foreground";
    popup.document.body.append(host);

    // Closing the browser window brings its content back to the page before the popup's document goes away.
    const onPopupClose = () => {
      document.adoptNode(host);
      setPopup(undefined);
    };
    const onPageClose = () => popup.close();
    popup.addEventListener("pagehide", onPopupClose);
    window.addEventListener("pagehide", onPageClose);

    return () => {
      undress();
      popup.removeEventListener("pagehide", onPopupClose);
      window.removeEventListener("pagehide", onPageClose);
    };
  }, [popup, host, title]);

  // The panel can end by itself, for example when a call is closed.
  const current = useRef<Window>(undefined);
  current.current = popup;
  useEffect(() => () => current.current?.close(), []);

  const detach = () => {
    const opened = openPopup(url ?? "", `plaios-${id}`, place);
    setBlocked(!opened);
    if (!opened) return;

    opened.focus();
    if (url) onClose();
    else setPopup(opened);
  };

  return { popup, blocked, host, slot, detach };
}
