import { Notice, Select } from "@plaios/microfrontend";

import { postJson, useRuntimeMutation } from "../../shared/api.js";
import { kindLabels } from "../../shared/health.js";
import { CORE_KINDS, type RuntimeSlotDto } from "../../shared/types.js";
import { shortName } from "../store/package-format.js";

/** Swaps a part PLAIOS needs for another package that can do the same job. */
export function ReplaceSelect({ slots }: { slots: RuntimeSlotDto[] }) {
  const swap = useRuntimeMutation((body: { kind: string; packageName: string; version: string }) => postJson("/api/settings/swap", body));
  const options = slots.filter(({ kind }) => CORE_KINDS.includes(kind)).flatMap(({ kind, current, options: all }) => all
    .filter(({ packageName }) => !current.some((item) => item.packageName === packageName))
    .map((option) => ({ kind, ...option })));
  if (!options.length) return null;

  const onChange = (value: string) => {
    const option = options.find(({ kind, packageName }) => `${kind} ${packageName}` === value);
    if (!option) return;
    if (!window.confirm(`Vuoi usare ${shortName(option.packageName)} per «${kindLabels[option.kind]}»? PLAIOS ricarica tutti i componenti.`)) return;

    swap.mutate({ kind: option.kind, packageName: option.packageName, version: option.version });
  };

  return <div className="mt-3">
    <Select value="" disabled={swap.isPending} aria-label="Sostituisci una parte" onChange={(event) => onChange(event.target.value)} className="max-w-xs">
      <option value="">{swap.isPending ? "Sostituzione…" : "Sostituisci con…"}</option>
      {slots.map(({ kind }) => {
        const own = options.filter((option) => option.kind === kind);

        return own.length ? <optgroup key={kind} label={kindLabels[kind]}>
          {own.map(({ packageName, version }) => <option key={packageName} value={`${kind} ${packageName}`}>{shortName(packageName)} {version}</option>)}
        </optgroup> : null;
      })}
    </Select>
    {swap.error ? <Notice tone="error" className="mt-2 text-sm">Sostituzione non riuscita. {swap.error.message}</Notice> : null}
  </div>;
}
