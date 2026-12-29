import { postJson, useRuntimeMutation } from "../../shared/api.js";
import { componentIssue } from "../../shared/health.js";
import { CORE_KINDS, type RuntimeComponentDto } from "../../shared/types.js";
import { Switch } from "../../shared/ui/switch.js";

interface Change {
  instanceId: string;
  enabled: boolean;
}

/** A rejected change leaves the switch on the state last reported by the host. */
export function EnabledSwitch({ component }: { component: RuntimeComponentDto }) {
  const toggle = useRuntimeMutation((change: Change) => postJson("/api/settings/component", change));
  const { instanceId } = component;
  const current = toggle.variables?.instanceId === instanceId;
  const pending = current && toggle.isPending;
  const enabled = pending ? toggle.variables.enabled : component.enabled !== false;
  const core = CORE_KINDS.includes(component.kind);
  const label = "Attivazione di " + instanceId + (core ? ". La modifica ricarica tutti i componenti." : "");

  return <div data-enabled-control="" className="grid min-w-0 justify-items-end gap-1">
    <span
      className="relative grid size-11 shrink-0 place-items-center [&>button]:after:absolute [&>button]:after:inset-0"
      title={label}
      aria-busy={pending}
    >
      <Switch
        checked={enabled}
        label={label}
        disabled={pending}
        onChange={(next) => toggle.mutate({ instanceId, enabled: next })}
      />
    </span>
    {current && toggle.error ? (
      <span role="alert" className="col-span-full max-w-[min(16rem,42vw)] text-left text-xs leading-5 text-destructive [overflow-wrap:anywhere]">
        {toggle.variables.enabled ? "Attivazione non riuscita." : "Disattivazione non riuscita."}{" "}
        {componentIssue(toggle.error.message, component.kind === "input" && !toggle.variables.enabled)}
      </span>
    ) : null}
  </div>;
}
