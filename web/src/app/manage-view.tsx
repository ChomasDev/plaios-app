import { cn } from "@plaios/microfrontend";

import { BuildView } from "../features/build/build-view.js";
import { ComponentPage } from "../features/build/component-page.js";
import { SystemView } from "../features/settings/system-view.js";
import { PackagePage } from "../features/store/package-page.js";
import { StoreView } from "../features/store/store-view.js";
import type { RuntimeComponentDto } from "../shared/types.js";
import type { Route, View } from "./routes.js";
import { Scroller } from "./shell.js";
import type { Theme } from "./use-theme.js";

const SECTIONS: readonly [View, string][] = [["components", "Componenti"], ["store", "Store"], ["settings", "Sistema"]];

/** Everything that configures PLAIOS, in three sections. */
export function ManageView({ route, components, theme }: { route: Route; components: RuntimeComponentDto[]; theme: Theme }) {
  return <Scroller key={`${route.view}/${route.selectedId ?? route.packageName ?? ""}`}>
    <nav aria-label="Impostazioni" className="mx-auto flex w-full max-w-3xl gap-5 px-3 sm:px-6">
      {SECTIONS.map(([view, label]) => <a
        key={view}
        href={`#${view}`}
        aria-current={view === route.view ? "page" : undefined}
        className={cn("border-b-2 border-transparent py-2 font-medium text-muted-foreground transition-colors hover:text-foreground", view === route.view && "border-foreground font-[650] text-foreground")}
      >{label}</a>)}
    </nav>
    <Section route={route} components={components} theme={theme} />
  </Scroller>;
}

function Section({ route, components, theme }: { route: Route; components: RuntimeComponentDto[]; theme: Theme }) {
  const selected = components.find((item) => item.instanceId === route.selectedId);
  if (selected) return <ComponentPage key={selected.instanceId} component={selected} />;
  if (route.packageName) return <PackagePage name={route.packageName} components={components} />;
  if (route.view === "store") return <StoreView key={route.query} initialQuery={route.query} />;
  if (route.view === "settings") return <SystemView theme={theme} />;

  return <BuildView components={components} />;
}
