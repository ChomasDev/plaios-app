import type { OpenUIComponentModule } from "@plaios/microfrontend";
import { useQuery } from "@tanstack/react-query";
import { memo } from "react";

import { mainHref } from "../../../app/routes.js";
import type { RuntimeComponentDto } from "../../../shared/types.js";
import { toInstance } from "../../surface/instance.js";
import { SurfaceBoundary } from "../../surface/surface-boundary.js";
import { useComponentData } from "../../surface/use-component-data.js";
import { useComponentStyles } from "../../surface/use-component-styles.js";

interface PluginComponentProps {
  component: RuntimeComponentDto;
  name: string;
  args: Record<string, unknown>;
}

// A streamed token only needs to update a renderer when its own arguments change.
export const PluginComponent = memo(function PluginComponent(props: PluginComponentProps) {
  return <SurfaceBoundary key={props.name}><Renderer {...props} /></SurfaceBoundary>;
}, (previous, next) => previous.component === next.component
  && previous.name === next.name && JSON.stringify(previous.args) === JSON.stringify(next.args));

function Renderer({ component, name, args }: PluginComponentProps) {
  const moduleUrl = component.web!.moduleUrl;
  const renderer = useQuery({
    queryKey: ["chat-renderer", moduleUrl, component.version, name],
    staleTime: Infinity,
    retry: false,
    queryFn: async () => {
      const module = await import(/* @vite-ignore */ moduleUrl) as { openui?: OpenUIComponentModule[] };
      const spec = module.openui?.find((item) => item.name === name);
      if (!spec) throw new Error("Missing renderer " + name);

      return spec;
    },
  });
  const data = useComponentData(component);
  const styled = useComponentStyles(component.web?.styleUrl);

  if (renderer.isError || data.isError) {
    return <a href={mainHref(component.instanceId)} className="font-[550] text-primary hover:underline">Apri {name}</a>;
  }
  if (!styled || !renderer.data || (component.hasDataBridge && data.isPending)) return null;

  const Render = renderer.data.component;
  return <div className="my-2"><Render component={toInstance(component)} data={data.data} args={args} onOpen={openApp} /></div>;
}

function openApp(instanceId: string) {
  location.hash = mainHref(instanceId);
}
