import { useState } from "react";
import { ArrowUpRight, Cable } from "lucide-react";

import { postJson, useRuntimeMutation } from "../../shared/api.js";
import type { RuntimeComponentDto } from "../../shared/types.js";

export function ComponentPort({ component }: { component: RuntimeComponentDto }) {
  const { instanceId, webPort, webPortError } = component;
  const [value, setValue] = useState(webPort?.toString() ?? "");
  const change = useRuntimeMutation<number | null>((port) =>
    postJson("/api/components/" + encodeURIComponent(instanceId) + "/web-port", { webPort: port }, "PUT"),
  );
  const candidate = value === "" ? null : Number(value);
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname);
  const unchanged = candidate === (webPort ?? null);

  return <details className="mb-6 rounded-xl border bg-card px-4 py-3 text-sm" open={webPortError ? true : undefined}>
    <summary className="cursor-pointer font-medium">
      <Cable size={17} className="mx-1.5 inline" /> Porta locale
      <span className="ml-2 text-muted-foreground">{webPort ?? "Disattivata"}</span>
    </summary>
    <p className="mt-3 max-w-prose text-muted-foreground">
      Apri solo questo pannello su una porta del computer che esegue PLAIOS. Usa gli stessi dati e lo stesso accesso di Main.
    </p>
    <form className="mt-4 flex flex-wrap items-end gap-3" onSubmit={(event) => {
      event.preventDefault();
      if (!change.isPending && (!unchanged || webPortError)) change.mutate(candidate);
    }}>
      <label className="grid gap-1">
        Porta su 127.0.0.1
        <input type="number" inputMode="numeric" min={1} max={65535} step={1} value={value}
          onChange={(event) => { setValue(event.target.value); change.reset(); }}
          placeholder="Es. 3210" disabled={change.isPending} className="w-36 rounded-md border bg-background px-3 py-2" />
      </label>
      <button type="submit" className="rounded-md bg-primary px-4 py-2 text-primary-foreground disabled:opacity-50"
        disabled={change.isPending || (unchanged && !webPortError)}>
        {change.isPending ? "Salvataggio…" : !value && webPort ? "Disattiva porta" : unchanged && webPortError ? "Riprova" : "Salva porta"}
      </button>
      {webPort && !webPortError && local ? <a href={"http://127.0.0.1:" + webPort + "/"} target="_blank" rel="noopener noreferrer"
        className="inline-flex items-center gap-1.5 py-2 underline">Apri pannello <ArrowUpRight size={15} /></a> : null}
    </form>
    <p className="mt-2 text-xs text-muted-foreground">Lascia il campo vuoto e salva per disattivare la porta. Il plugin rimane in Main.</p>
    {change.error || webPortError ? <p role="alert" className="mt-2 text-destructive">{change.error?.message ?? webPortError}</p> : null}
    {change.isSuccess && unchanged ? <p role="status" className="mt-2">Impostazione salvata.</p> : null}
  </details>;
}
