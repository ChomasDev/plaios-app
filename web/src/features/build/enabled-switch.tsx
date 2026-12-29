import { Switch, cn } from "@plaios/microfrontend";

import { postJson, useRuntimeMutation } from "../../shared/api.js";
import { componentIssue } from "../../shared/health.js";
import { CORE_KINDS, type RuntimeComponentDto } from "../../shared/types.js";

interface Change { instanceId: string; enabled: boolean }

/** Turns a component on or off. A rejected change goes back to what the host reports, and says why. */
export function EnabledSwitch({ component, name = component.instanceId, className }: { component: RuntimeComponentDto; name?: string; className?: string }) {
  const toggle = useRuntimeMutation((change: Change) => postJson("/api/settings/component", change));
  const { instanceId, kind } = component;
  const pending = toggle.isPending;
  const enabled = pending ? toggle.variables.enabled : component.enabled !== false;
  const label = `Attivazione di ${name}${CORE_KINDS.includes(kind) ? ". La modifica ricarica tutti i componenti" : ""}`;

  return <div data-enabled-control="" className={cn("flex flex-wrap items-center justify-end gap-x-3", className)}>
    <span title={label} aria-busy={pending} className="relative grid size-11 shrink-0 place-items-center">
      <Switch
        checked={enabled}
        aria-label={label}
        disabled={pending}
        onChange={(next) => toggle.mutate({ instanceId, enabled: next })}
        className="after:absolute after:-inset-2.5"
      />
    </span>
    {toggle.error ? <p role="alert" className="max-w-[44ch] text-sm [overflow-wrap:anywhere] text-destructive">
      {toggle.variables.enabled ? "Attivazione non riuscita." : "Disattivazione non riuscita."}{" "}
      {componentIssue(toggle.error.message, kind === "input" && !toggle.variables.enabled)}
    </p> : null}
  </div>;
}
