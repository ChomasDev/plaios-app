import { Button, Facts, Notice } from "@plaios/microfrontend";
import { PictureInPicture2 } from "lucide-react";

import { navigate, packageHref } from "../../app/routes.js";
import { postJson, useRuntimeMutation } from "../../shared/api.js";
import { componentIssue } from "../../shared/health.js";
import { CORE_KINDS, TOGGLE_KINDS, type RuntimeComponentDto } from "../../shared/types.js";
import { BackLink } from "../../shared/ui/back-link.js";
import { appsFor } from "../apps/apps-model.js";
import { useAppWindow } from "../apps/use-app-window.js";
import { useMainEntries } from "../apps/use-apps.js";
import { shortName } from "../store/package-format.js";
import { Surface } from "../surface/surface.js";
import { ComponentPort } from "./component-port.js";
import { EnabledSwitch } from "./enabled-switch.js";

/** One component to configure: its own page, then the technical details for who needs them. */
export function ComponentPage({ component }: { component: RuntimeComponentDto }) {
  const openWindow = useAppWindow();
  const app = appsFor([component], useMainEntries().data ?? [], [])[0]!;
  const canToggle = TOGGLE_KINDS.includes(component.kind);

  return <div className="mx-auto w-full max-w-3xl min-w-0 px-3 pt-4 pb-28 sm:px-6">
    <div className="flex items-center gap-1">
      <span className="mr-auto"><BackLink href="#components" label="Componenti" /></span>
      {component.enabled ? <Button variant="ghost" size="icon" title="Apri in una finestra" aria-label="Apri in una finestra" onClick={() => openWindow(app)} className="max-sm:hidden"><PictureInPicture2 /></Button> : null}
      {canToggle ? <EnabledSwitch component={component} name={app.title} /> : null}
    </div>
    {component.runtimeError ? <RuntimeProblem error={component.runtimeError} /> : null}
    <div className="app-body pt-2"><Surface component={component} /></div>
    <Advanced component={component} />
  </div>;
}

function RuntimeProblem({ error }: { error: string }) {
  const reload = useRuntimeMutation(() => postJson("/api/runtime/reload", {}));

  return <div className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
    <Notice tone="error">{componentIssue(reload.error?.message ?? error)}</Notice>
    <Button variant="outline" size="sm" disabled={reload.isPending} onClick={() => reload.mutate()}>{reload.isPending ? "Riprovo…" : "Riprova"}</Button>
  </div>;
}

function Advanced({ component }: { component: RuntimeComponentDto }) {
  const { instanceId, packageName, version, channel, kind, web, webPort, webPortError } = component;
  const restart = useRuntimeMutation(() => postJson("/api/components/restart", { instanceIds: [instanceId] }));
  const remove = useRuntimeMutation(() => postJson("/api/settings/component", { instanceId }, "DELETE"));
  const error = restart.error ?? remove.error;
  const reloadsAll = CORE_KINDS.includes(kind);

  const onRemove = () => {
    if (!window.confirm(`Vuoi togliere ${instanceId} da PLAIOS? La sua configurazione va persa.`)) return;

    remove.mutate(undefined, { onSuccess: () => navigate("components") });
  };

  return <details className="mt-12 border-t pt-4" open={webPortError ? true : undefined}>
    <summary className="w-fit rounded-md font-medium text-muted-foreground hover:text-foreground">Versione, porta e riavvio</summary>
    <div className="space-y-7 pt-4">
      <Facts items={[
        { label: "Pacchetto", value: <a href={packageHref(packageName)} className="text-primary hover:underline">{shortName(packageName)} {version}</a> },
        { label: "Identificativo", value: instanceId },
        ...(channel ? [{ label: "Canale", value: channel }] : []),
      ]} />
      {web || webPort ? <ComponentPort component={component} /> : null}
      <div>
        <div className="-ml-3.5 flex flex-wrap gap-1">
          <Button variant="ghost" disabled={restart.isPending || !component.enabled} onClick={() => restart.mutate()}>{restart.isPending ? "Riavvio…" : "Riavvia"}</Button>
          {kind === "action" ? <Button variant="ghost" disabled={remove.isPending} onClick={onRemove} className="hover:text-destructive">{remove.isPending ? "Rimozione…" : "Rimuovi"}</Button> : null}
        </div>
        {reloadsAll ? <p className="mt-1 text-sm text-muted-foreground">Se lo riavvii, lo accendi o lo spegni, PLAIOS ricarica tutti i componenti.</p> : null}
        {error ? <Notice tone="error" className="mt-2 text-sm">{error.message}</Notice> : null}
      </div>
    </div>
  </details>;
}
