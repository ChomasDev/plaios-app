import { cn } from "@plaios/microfrontend";
import { History, Settings, type LucideIcon } from "lucide-react";

import { Launcher } from "../features/apps/launcher.js";
import type { App } from "../features/apps/apps-model.js";
import { homeHref, type Route } from "./routes.js";

/** The way home on the left; apps, past conversations and settings on the right. Everything else is on the page. */
export function Header({ route, apps, attention }: { route: Route; apps: readonly App[]; attention: number }) {
  const isManaging = route.view === "components" || route.view === "store" || route.view === "settings";

  return <header className="relative z-20 flex h-[62px] shrink-0 items-center gap-1 px-3 sm:px-6">
    <a href={homeHref} aria-label="PLAIOS, torna agli agenti" className="mr-auto flex items-center gap-[9px] rounded-lg text-lg font-bold tracking-[-0.02em]">
      <svg aria-hidden="true" width="28" height="28" viewBox="0 0 32 32" fill="none" className="text-primary">
        <rect x="1" y="1" width="30" height="30" rx="9" fill="currentColor" />
        <path d="M8 21V10.5A1.5 1.5 0 0 1 9.5 9H19a5 5 0 0 1 0 10h-5m0-5h5m-5 5v5" stroke="var(--background)" strokeWidth="2.4" strokeLinecap="round" />
      </svg>
      plaios
    </a>
    <Launcher apps={apps} />
    <Tool href="#history" label="Cronologia" icon={History} current={route.view === "history"} />
    <Tool href="#components" label={attention ? `Impostazioni, ${attention} da controllare` : "Impostazioni"} icon={Settings} current={isManaging} alert={attention > 0} />
  </header>;
}

function Tool({ href, label, icon: Icon, current, alert }: { href: string; label: string; icon: LucideIcon; current: boolean; alert?: boolean }) {
  return <a
    href={href}
    title={label}
    aria-label={label}
    aria-current={current ? "page" : undefined}
    className="relative grid size-[38px] place-items-center rounded-[10px] text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground aria-[current]:bg-foreground/5 aria-[current]:text-foreground"
  >
    <Icon className="size-[18px]" />
    {alert ? <span className={cn("absolute top-2 right-2 size-2 rounded-full bg-destructive ring-2 ring-background")} /> : null}
  </a>;
}
