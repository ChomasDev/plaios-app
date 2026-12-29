import type { LucideIcon } from "lucide-react";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";

import { FloatingWindow, PanelLayer } from "./floating-window.js";
import type { Area } from "./geometry.js";

export interface WindowPage {
  id: string;
  title: string;
  icon?: LucideIcon;
  /** A page of PLAIOS made for a window, on this same address. */
  url: string;
  size?: Area;
}

interface Windows {
  /** Opens a page over the current one, or brings it back to the front if it is open. */
  open(page: WindowPage, options?: { expanded?: boolean }): void;
  close(id?: string): void;
  ids: readonly string[];
}

interface OpenPage extends WindowPage { expanded: boolean; round: number }

const SIZE: Area = { width: 640, height: 560 };
const WindowsContext = createContext<Windows | undefined>(undefined);

export function WindowsProvider({ children }: { children: ReactNode }) {
  const [pages, setPages] = useState<OpenPage[]>([]);
  const [panels, setPanels] = useState<HTMLElement | null>(null);

  const open = useCallback<Windows["open"]>((page, { expanded } = {}) => setPages((current) => {
    const known = current.find(({ id }) => id === page.id);
    if (!known) return [...current, { ...page, expanded: expanded ?? false, round: 0 }];

    return current.map((item) => item === known
      ? { ...known, ...page, expanded: expanded ?? known.expanded, round: known.round + 1 }
      : item);
  }), []);

  /** Without an id it closes the last one opened. */
  const close = useCallback<Windows["close"]>((id) => setPages((current) => id === undefined
    ? current.slice(0, -1)
    : current.filter((page) => page.id !== id)), []);

  const ids = useMemo(() => pages.map(({ id }) => id), [pages]);
  const windows = useMemo(() => ({ open, close, ids }), [open, close, ids]);

  return <WindowsContext value={windows}>
    <PanelLayer value={panels}>{children}</PanelLayer>
    <div className="relative z-30">
      {pages.map(({ id, title, icon, url, size = SIZE, expanded, round }, step) => <FloatingWindow
        key={id}
        id={id}
        title={title}
        icon={icon}
        size={size}
        step={step}
        url={url}
        round={round}
        expanded={expanded}
        onExpand={(next) => setPages((current) => current.map((page) => page.id === id ? { ...page, expanded: next } : page))}
        onClose={() => close(id)}
      >
        <iframe key={url} title={title} src={url} allow="microphone; camera; clipboard-write; fullscreen" />
      </FloatingWindow>)}
    </div>
    <div ref={setPanels} className="relative z-40" />
  </WindowsContext>;
}

export function useWindows(): Windows {
  const windows = useContext(WindowsContext);
  if (!windows) throw new Error("useWindows needs a WindowsProvider above it");

  return windows;
}
