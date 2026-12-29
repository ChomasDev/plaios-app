import { Button, cn } from "@plaios/microfrontend";

import { componentHref } from "../../app/routes.js";
import { postJson, useRuntimeMutation } from "../../shared/api.js";
import { componentHealth, componentIssue, kindLabels } from "../../shared/health.js";
import { panelIcon } from "../../shared/kind-icons.js";
import { TOGGLE_KINDS, type RuntimeSlotDto } from "../../shared/types.js";
import type { App } from "../apps/apps-model.js";
import { EnabledSwitch } from "./enabled-switch.js";

/** One component: its name opens it, the switch turns it on or off. Only a problem adds a line. */
export function ComponentRow({ app, slot, withKind, withId }: {
  app: App;
  slot?: RuntimeSlotDto;
  withKind?: boolean;
  /** Tells apart two components with the same name. */
  withId?: boolean;
}) {
  const { component, title, icon } = app;
  const Icon = panelIcon(component.kind, icon);
  const health = componentHealth(component);
  const about = [withKind ? kindLabels[component.kind] : undefined, withId ? component.instanceId : undefined].filter(Boolean).join(", ");
  const issue = component.runtimeError ?? component.webPortError;

  return <li data-instance-id={component.instanceId} data-health={health} className="flex flex-wrap items-center gap-x-3">
    <a href={componentHref(component.instanceId)} title={`Gestisci ${component.instanceId}`} className="group flex min-h-[52px] min-w-0 flex-1 items-center gap-3.5 rounded-lg py-2">
      <Icon aria-hidden="true" className={cn("size-5 shrink-0 text-primary", health === "off" && "text-muted-foreground")} />
      <span className="min-w-0 flex-1">
        <span className={cn("block truncate font-[550] decoration-foreground/35 underline-offset-[3px] group-hover:underline", health === "off" && "text-muted-foreground")}>{title}</span>
        {about ? <span className="block truncate text-sm text-muted-foreground">{about}</span> : null}
        {issue ? <span className="block text-sm [overflow-wrap:anywhere] text-destructive">{componentIssue(issue)}</span> : null}
      </span>
    </a>
    {slot && slot.current.length > 1 ? <ActiveChoice slot={slot} instanceId={component.instanceId} /> : null}
    {TOGGLE_KINDS.includes(component.kind) ? <EnabledSwitch component={component} name={title} /> : null}
  </li>;
}

/** When several components could do the same job, only one does. The models can be switched here. */
function ActiveChoice({ slot, instanceId }: { slot: RuntimeSlotDto; instanceId: string }) {
  const choose = useRuntimeMutation(() => postJson("/api/settings/active", { kind: slot.kind, instanceId }));
  if (slot.active === undefined) return null;
  if (slot.active === instanceId) return <span className="text-sm font-[550] text-primary">In uso</span>;
  if (slot.kind !== "system1" && slot.kind !== "system2") return <span className="text-sm text-muted-foreground">Non usato</span>;

  return <>
    <Button variant="outline" size="sm" disabled={choose.isPending} onClick={() => choose.mutate()}>{choose.isPending ? "Cambio…" : "Usa questo"}</Button>
    {choose.error ? <p role="alert" className="basis-full pb-2 text-sm text-destructive">{choose.error.message}</p> : null}
  </>;
}
