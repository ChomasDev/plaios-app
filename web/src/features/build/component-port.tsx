import { Button, Input, Label, Notice } from "@plaios/microfrontend";
import { ArrowUpRight } from "lucide-react";
import { useId, useState } from "react";

import { postJson, useRuntimeMutation } from "../../shared/api.js";
import type { RuntimeComponentDto } from "../../shared/types.js";

/** The same page on a port of its own, on the computer that runs PLAIOS. */
export function ComponentPort({ component }: { component: RuntimeComponentDto }) {
  const { instanceId, webPort, webPortError } = component;
  const id = useId();
  const [value, setValue] = useState(webPort?.toString() ?? "");
  const change = useRuntimeMutation<number | null>((port) =>
    postJson(`/api/components/${encodeURIComponent(instanceId)}/web-port`, { webPort: port }, "PUT"),
  );
  const candidate = value === "" ? null : Number(value);
  const isUnchanged = candidate === (webPort ?? null);
  const isLocal = ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname);
  const error = change.error?.message ?? webPortError;

  return <form onSubmit={(event) => {
    event.preventDefault();
    if (!change.isPending && (!isUnchanged || webPortError)) change.mutate(candidate);
  }}>
    <Label htmlFor={id}>Porta locale</Label>
    <p id={`${id}-hint`} className="mt-1 mb-2.5 max-w-[60ch] text-sm text-muted-foreground">Apre solo questa pagina su una porta del computer che esegue PLAIOS. Lascia vuoto per non usarla.</p>
    <div className="flex flex-wrap items-center gap-2">
      <Input
        id={id}
        type="number"
        inputMode="numeric"
        min={1}
        max={65535}
        step={1}
        value={value}
        placeholder="Es. 3210"
        aria-describedby={`${id}-hint`}
        disabled={change.isPending}
        onChange={(event) => { setValue(event.target.value); change.reset(); }}
        className="w-32"
      />
      <Button type="submit" variant="outline" disabled={change.isPending || (isUnchanged && !webPortError)} className="h-10">
        {change.isPending ? "Salvataggio…" : !value && webPort ? "Disattiva porta" : isUnchanged && webPortError ? "Riprova" : "Salva porta"}
      </Button>
      {webPort && !webPortError && isLocal ? <a href={`http://127.0.0.1:${webPort}/`} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 px-2 text-sm font-[550] text-primary hover:underline">Apri pannello<ArrowUpRight className="size-[15px]" /></a> : null}
    </div>
    {error ? <Notice tone="error" className="mt-2 text-sm">{error}</Notice> : null}
    {change.isSuccess && isUnchanged ? <p role="status" className="mt-2 text-sm text-muted-foreground">Impostazione salvata.</p> : null}
  </form>;
}
