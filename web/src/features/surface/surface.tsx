import { CapabilityMicrofrontend, type MicrofrontendComponent } from "@plaios/microfrontend";
import { useQueryClient } from "@tanstack/react-query";
import { Suspense, lazy, useMemo } from "react";

import { postJson } from "../../shared/api.js";
import type { RuntimeComponentDto } from "../../shared/types.js";
import { ChatCard } from "./chat-card.js";
import { toInstance } from "./instance.js";
import { SurfaceBoundary } from "./surface-boundary.js";
import { componentDataKey, useComponentData } from "./use-component-data.js";
import { useComponentStyles } from "./use-component-styles.js";

type Variant = "page" | "chat" | "scene";

/**
 * Renders a package's own microfrontend with its data bridge, config saving and an error boundary.
 * The "chat" variant uses the module's `Chat` export, a compact card for answers; packages without one render nothing.
 * The "scene" variant uses `Scene`, a borderless view the canvas places straight on its background.
 */
export function Surface({ component, variant = "page" }: { component: RuntimeComponentDto; variant?: Variant }) {
  return <SurfaceBoundary key={component.instanceId}><DynamicSurface component={component} variant={variant} /></SurfaceBoundary>;
}

function DynamicSurface({ component, variant }: { component: RuntimeComponentDto; variant: Variant }) {
  const queryClient = useQueryClient();
  const data = useComponentData(component);
  const styled = useComponentStyles(component.web?.styleUrl);
  // Only a new web module (or variant) needs a new lazy component; the closure's id/instanceId never change with it.
  const Microfrontend = useMemo(() => loadMicrofrontend(component, variant), [component.web, variant]);
  const onSaveConfig = async (config: Record<string, unknown>) => {
    await postJson("/api/configuration", { instanceId: component.instanceId, config }, "PUT");
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["runtime"] }),
      queryClient.invalidateQueries({ queryKey: ["main"] }),
      queryClient.invalidateQueries({ queryKey: componentDataKey(component.instanceId) }),
    ]);
  };
  if (data.isError) {
    return <div role="alert" className="space-y-2 py-4 text-sm">
      <p>Non riesco a caricare i dati del pannello.</p>
      <button type="button" className="underline" onClick={() => void data.refetch()}>Riprova</button>
    </div>;
  }

  if (!styled || (component.hasDataBridge && data.isPending)) {
    return variant === "page" ? <SurfaceSkeleton /> : null;
  }

  return <Suspense fallback={variant === "page" ? <SurfaceSkeleton /> : null}>
    <Microfrontend component={toInstance(component)} data={data.data} onSaveConfig={variant === "page" ? onSaveConfig : undefined} />
  </Suspense>;
}

function loadMicrofrontend(component: RuntimeComponentDto, variant: Variant): MicrofrontendComponent {
  const web = component.web;
  if (!web) return variant === "page" ? CapabilityMicrofrontend as MicrofrontendComponent : Nothing;
  return lazy(async () => {
    const module = await import(/* @vite-ignore */ web.moduleUrl) as Record<string, unknown>;
    if (variant === "chat") return { default: chatCard(component, module.Chat as MicrofrontendComponent | undefined) };
    if (variant === "scene") return { default: (module.Scene as MicrofrontendComponent | undefined) ?? Nothing };
    const exported = module[web.exportName] ?? module.default;
    if (typeof exported !== "function") throw new Error(`Microfrontend export ${web.exportName} was not found`);
    return { default: exported as MicrofrontendComponent };
  });
}

function chatCard(component: RuntimeComponentDto, Chat?: MicrofrontendComponent): MicrofrontendComponent {
  if (!Chat) return Nothing;
  return (props) => <ChatCard component={component}><Chat {...props} /></ChatCard>;
}

function SurfaceSkeleton() {
  return <div className="space-y-3 p-6" aria-label="Caricamento pannello" aria-busy="true">
    <div className="h-4 w-1/3 animate-pulse rounded-full bg-muted" />
    <div className="h-24 animate-pulse rounded-xl bg-muted/70" />
  </div>;
}

function Nothing() { return null; }
