import { Button, Notice } from "@plaios/microfrontend";

import { componentHref } from "../../app/routes.js";
import { postJson, useRuntime, useRuntimeMutation, useTelemetry } from "../../shared/api.js";
import { formatAgo } from "../../shared/format.js";
import { componentHealth, componentIssue } from "../../shared/health.js";
import { Section } from "../../shared/ui/section.js";

const SHOWN_RUNS = 5;

/** Everything that is broken right now, first thing on the page. */
export function StatusSection() {
  const components = useRuntime().data?.components ?? [];
  const runs = useTelemetry().data?.runs.recent ?? [];
  const reload = useRuntimeMutation(() => postJson("/api/runtime/reload", {}));
  const failing = components.filter((item) => componentHealth(item) === "error");
  const failedRuns = runs.filter(({ ok }) => !ok).slice(-SHOWN_RUNS).reverse();
  const running = components.filter((item) => componentHealth(item) === "online").length;

  return <Section title="Stato">
    <p>{failing.length ? `${running} componenti attivi, ${failing.length} da controllare.` : `Tutto funziona: ${running} componenti attivi.`}</p>
    {failing.length ? <ul className="mt-2 divide-y">
      {failing.map((item) => <li key={item.instanceId} className="py-2.5">
        <a href={componentHref(item.instanceId)} className="font-[550] hover:underline hover:underline-offset-[3px]">{item.instanceId}</a>
        <p className="text-sm [overflow-wrap:anywhere] text-destructive">{componentIssue(item.runtimeError ?? item.webPortError!)}</p>
      </li>)}
    </ul> : null}
    {failedRuns.length ? <details className="mt-2">
      <summary className="w-fit rounded-md text-sm font-medium text-muted-foreground hover:text-foreground">Risposte non riuscite di recente, {failedRuns.length}</summary>
      <ul className="mt-1 divide-y">{failedRuns.map(({ at, channel, error }) => <li key={at} className="py-2.5 text-sm">
        <p className="[overflow-wrap:anywhere]">{error ?? "Errore sconosciuto"}</p>
        <p className="text-muted-foreground">{channel}, {formatAgo(at)}</p>
      </li>)}</ul>
    </details> : null}
    <Button variant="outline" size="sm" disabled={reload.isPending} onClick={() => reload.mutate()} className="mt-3">{reload.isPending ? "Ricarico…" : "Ricarica i componenti"}</Button>
    {reload.error ? <Notice tone="error" className="mt-2">{reload.error.message}</Notice> : null}
  </Section>;
}
