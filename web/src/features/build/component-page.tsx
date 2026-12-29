import { navigate } from "../../app/routes.js";
import { postJson, requestJson, useRuntimeMutation } from "../../shared/api.js";
import { componentHealth, componentIssue, healthLabels } from "../../shared/health.js";
import { CORE_KINDS, TOGGLE_KINDS, type RuntimeComponentDto } from "../../shared/types.js";
import { BackLink } from "../../shared/ui/back-link.js";
import { Notice } from "../../shared/ui/notice.js";
import { StatusDot } from "../../shared/ui/status-dot.js";
import { Surface } from "../surface/surface.js";
import { ComponentPort } from "./component-port.js";
import { EnabledSwitch } from "./enabled-switch.js";

export function ComponentPage({ component }: { component: RuntimeComponentDto }) {
  // No page title: the package's own microfrontend names itself.
  return <div className="mx-auto w-full min-w-0 max-w-6xl px-4 py-6 [overflow-wrap:anywhere] sm:px-6 sm:py-8">
    <div className="mb-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <BackLink href="#components" label="Torna a Build" />
        <ComponentMeta component={component} />
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
        {component.kind === "env" ? <EnvironmentReload /> : null}
        <ComponentStatus component={component} />
      </div>
      {CORE_KINDS.includes(component.kind) && TOGGLE_KINDS.includes(component.kind) ? (
        <p className="basis-full text-xs text-muted-foreground">
          Se attivi o disattivi questo componente, PLAIOS ricarica tutti i componenti.
        </p>
      ) : null}
    </div>
    {component.web || component.webPort ? <ComponentPort key={component.instanceId} component={component} /> : null}
    {component.runtimeError ? <RuntimeErrorNotice error={component.runtimeError} /> : null}
    {/* The page already frames the surface, so flatten MicrofrontendFrame's own padding and full-height shell. */}
    <div className="[&>div]:min-h-0 [&>div]:p-0"><Surface component={component} /></div>
    {component.kind === "action" ? <RemoveButton component={component} /> : null}
  </div>;
}

function EnvironmentReload() {
  const reload = useRuntimeMutation(() => postJson("/api/runtime/reload", {}));

  return <>
    {reload.isError ? <span role="alert" className="text-sm text-destructive">Ricaricamento non riuscito. {reload.error.message}</span> : null}
    <button
      type="button"
      className="min-h-11 rounded-md border px-3 py-1.5 text-sm hover:bg-muted"
      disabled={reload.isPending}
      onClick={() => reload.mutate()}
    >
      {reload.isPending ? "Ricaricamento…" : "Ricarica tutti i componenti"}
    </button>
  </>;
}

function ComponentStatus({ component }: { component: RuntimeComponentDto }) {
  const health = componentHealth(component);
  return <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm">
    <span className="flex items-center gap-2 text-muted-foreground"><StatusDot health={health} />{healthLabels[health]}</span>
    {TOGGLE_KINDS.includes(component.kind) ? <EnabledSwitch component={component} /> : null}
  </div>;
}

function ComponentMeta({ component }: { component: RuntimeComponentDto }) {
  return <p className="flex min-w-0 flex-wrap items-center gap-x-2 text-xs leading-5 text-muted-foreground">
    <span>{component.packageName} {component.version}</span>
    <span>·</span>
    <span>{component.instanceId}</span>
  </p>;
}

function RuntimeErrorNotice({ error }: { error: string }) {
  const reload = useRuntimeMutation(() => requestJson("/api/runtime/reload", { method: "POST" }));
  return <Notice tone="error">
    <span className="min-w-0 flex-1">
      {reload.error ? <>Ricaricamento non riuscito. {componentIssue(reload.error.message)}</> : componentIssue(error)}
    </span>
    <button type="button" className="min-h-11 shrink-0 underline-offset-4 hover:underline" disabled={reload.isPending} onClick={() => reload.mutate()}>
      {reload.isPending ? "Ricaricamento…" : "Riprova"}
    </button>
  </Notice>;
}

function RemoveButton({ component }: { component: RuntimeComponentDto }) {
  const remove = useRuntimeMutation(() => postJson("/api/settings/component", { instanceId: component.instanceId }, "DELETE"));
  const onClick = () => {
    if (!window.confirm(`Vuoi rimuovere ${component.instanceId} dalla configurazione di PLAIOS?`)) return;
    remove.mutate(undefined, { onSuccess: () => navigate("components") });
  };
  return <div className="mt-10">
    {remove.error ? <Notice tone="error">Rimozione non riuscita. {remove.error.message}</Notice> : null}
    <button type="button" className="min-h-11 text-sm text-muted-foreground transition-colors hover:text-destructive" disabled={remove.isPending} onClick={onClick}>
      {remove.isPending ? "Rimozione…" : "Rimuovi questo componente"}
    </button>
  </div>;
}
