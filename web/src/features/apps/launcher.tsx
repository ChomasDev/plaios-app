import { LayoutGrid, Search } from "lucide-react";
import { useEffect, useRef, useState, type MouseEvent } from "react";

import { mainHref } from "../../app/routes.js";
import { panelIcon } from "../../shared/kind-icons.js";
import { useEscape } from "../windows/use-escape.js";
import { searchApps, type App } from "./apps-model.js";
import { useAppWindow } from "./use-app-window.js";

/** Every app, only when asked for: a button in the header, or ⌘K from anywhere. */
export function Launcher({ apps }: { apps: readonly App[] }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
    button.current?.focus();
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k") return;

      event.preventDefault();
      setOpen((current) => !current);
    };
    window.addEventListener("keydown", onKeyDown);

    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return <>
    <button
      ref={button}
      type="button"
      aria-expanded={open}
      aria-haspopup="dialog"
      title="App (⌘K)"
      onClick={() => setOpen(!open)}
      className="flex h-[38px] items-center gap-2 rounded-[10px] px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground aria-expanded:bg-foreground/5 aria-expanded:text-foreground max-sm:w-10 max-sm:justify-center max-sm:px-0"
    >
      <LayoutGrid className="size-[18px]" />
      <span className="max-sm:sr-only">App</span>
    </button>
    {open ? <AppGrid apps={apps} onClose={close} onPick={() => setOpen(false)} /> : null}
  </>;
}

function AppGrid({ apps, onClose, onPick }: { apps: readonly App[]; onClose(): void; onPick(): void }) {
  const [search, setSearch] = useState("");
  const panel = useRef<HTMLDivElement>(null);
  const openWindow = useAppWindow();
  const found = searchApps(apps, search);
  useEscape(onClose);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element;
      if (!panel.current?.contains(target) && !target.closest("[aria-haspopup=dialog]")) onPick();
    };
    document.addEventListener("pointerdown", onPointerDown);

    return () => document.removeEventListener("pointerdown", onPointerDown);
  });

  const pick = (app: App, event?: MouseEvent) => {
    // The browser's own ways of opening a link elsewhere keep working.
    if (event && (event.metaKey || event.ctrlKey || event.shiftKey)) return;

    event?.preventDefault();
    onPick();
    openWindow(app);
  };

  return <div
    ref={panel}
    role="dialog"
    aria-label="App"
    className="menu absolute top-14 right-3 z-[70] flex max-h-[min(620px,calc(100svh-80px))] w-[min(430px,calc(100%-24px))] flex-col rounded-[18px] border bg-popover p-3"
  >
    <label className="flex h-10 shrink-0 items-center gap-2.5 rounded-[11px] bg-foreground/5 px-3">
      <Search className="size-[17px] text-muted-foreground" />
      <input
        autoFocus
        type="search"
        value={search}
        placeholder="Cerca app"
        aria-label="Cerca app"
        onChange={(event) => setSearch(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && found[0]) pick(found[0]);
        }}
        className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground"
      />
    </label>
    <ul className="my-2.5 grid min-h-0 grid-cols-3 gap-0.5 overflow-y-auto overscroll-contain sm:grid-cols-4">
      {found.map((app) => <li key={app.component.instanceId}><AppTile app={app} onPick={(event) => pick(app, event)} /></li>)}
      {found.length ? null : <li className="col-span-full px-2 py-5 text-muted-foreground">Nessuna app con questo nome.</li>}
    </ul>
    <footer className="flex shrink-0 justify-between border-t pt-2.5 text-sm font-medium text-muted-foreground *:rounded-[7px] *:px-1.5 *:py-1 *:transition-colors *:hover:bg-foreground/5 *:hover:text-foreground">
      <a href="#store" onClick={onPick}>Apri lo Store</a>
      <a href="#canvas" onClick={onPick}>Canvas</a>
      <a href="#components" onClick={onPick}>Gestisci componenti</a>
    </footer>
  </div>;
}

function AppTile({ app, onPick }: { app: App; onPick(event: MouseEvent): void }) {
  const { component, title, icon, duplicate } = app;
  const Icon = panelIcon(component.kind, icon);

  return <a
    href={mainHref(component.instanceId)}
    title={component.instanceId}
    onClick={onPick}
    className="flex flex-col items-center gap-[7px] rounded-xl px-1 pt-3 pb-2.5 text-center text-[13px] leading-[1.25] transition-colors hover:bg-foreground/5"
  >
    <Icon className="size-[22px] text-primary" />
    <span className="line-clamp-2 w-full break-words">{title}</span>
    {duplicate ? <span className="-mt-1 w-full truncate text-xs text-muted-foreground">{component.id}</span> : null}
  </a>;
}
