import { cn } from "@plaios/microfrontend";
import { ArrowUpRight, PictureInPicture2, SlidersHorizontal, Star } from "lucide-react";
import type { ReactNode } from "react";

import { componentHref, homeHref } from "../../app/routes.js";
import type { RuntimeComponentDto } from "../../shared/types.js";
import { TOGGLE_KINDS } from "../../shared/types.js";
import { BackLink } from "../../shared/ui/back-link.js";
import { EnabledSwitch } from "../build/enabled-switch.js";
import { Surface } from "../surface/surface.js";
import type { App } from "./apps-model.js";
import { useAppWindow } from "./use-app-window.js";

/** One app on the whole page. */
export function AppPage({ app, onPin }: { app: App | undefined; onPin(): void }) {
  return <div className="mx-auto w-full max-w-5xl px-3 pt-2 pb-28 sm:px-6">
    <div className="flex items-center gap-1">
      <span className="mr-auto"><BackLink href={homeHref} label="Agenti" /></span>
      {app ? <AppTools app={app} onPin={onPin} /> : null}
    </div>
    {app ? <AppBody component={app.component} /> : <p role="alert" className="py-10">Questa app non è installata.</p>}
  </div>;
}

function AppTools({ app, onPin }: { app: App; onPin(): void }) {
  const { component, pinned } = app;
  const openWindow = useAppWindow();
  const isLocal = ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname);
  const port = isLocal && !component.webPortError ? component.webPort : undefined;

  return <>
    {port ? <Tool label={`Porta ${port}`} href={`http://127.0.0.1:${port}/`}><ArrowUpRight /></Tool> : null}
    <Tool label={pinned ? "Togli dai preferiti" : "Tieni tra i preferiti"} pressed={pinned} onClick={onPin}><Star fill={pinned ? "currentColor" : "none"} /></Tool>
    <Tool label="Gestisci" href={componentHref(component.instanceId)}><SlidersHorizontal /></Tool>
    <Tool label="Apri in una finestra" onClick={() => { openWindow(app); location.hash = homeHref; }} className="max-sm:hidden"><PictureInPicture2 /></Tool>
  </>;
}

function Tool({ label, href, pressed, onClick, className, children }: {
  label: string; href?: string; pressed?: boolean; onClick?(): void; className?: string; children: ReactNode;
}) {
  const style = cn("grid size-9 place-items-center rounded-xl text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground aria-pressed:text-primary [&_svg]:size-[17px]", className);
  if (href) return <a href={href} title={label} aria-label={label} className={style} {...(href.startsWith("http") ? { target: "_blank", rel: "noopener noreferrer" } : {})}>{children}</a>;

  return <button type="button" title={label} aria-label={label} aria-pressed={pressed} onClick={onClick} className={style}>{children}</button>;
}

/** The app's own page, or the reason why it cannot show. */
export function AppBody({ component }: { component: RuntimeComponentDto }) {
  const { enabled, runtimeError, webPortError, web, instanceId, kind } = component;

  return <div data-instance-id={instanceId} className="app-body">
    {webPortError ? <p role="alert" className="pt-4 text-sm text-destructive">{webPortError}. La pagina resta disponibile qui.</p> : null}
    {runtimeError ? <p role="alert" className="pt-4 text-sm text-destructive">{runtimeError}</p> : null}
    {enabled ? null : <div className="flex items-center gap-4 py-4 text-muted-foreground">
      <span>Questa app è disattivata.</span>
      {TOGGLE_KINDS.includes(kind) ? <EnabledSwitch component={component} /> : null}
    </div>}
    {web ? <Surface key={instanceId} component={component} /> : <p className="py-10 text-muted-foreground">Questo componente non ha una pagina.</p>}
  </div>;
}
