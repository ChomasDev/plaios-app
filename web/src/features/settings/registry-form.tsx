import { Button, Input, Notice } from "@plaios/microfrontend";
import { useState } from "react";

import { postJson, useRuntimeMutation } from "../../shared/api.js";
import { Section } from "../../shared/ui/section.js";

const PRESETS = [
  { label: "npm pubblico", url: "https://registry.npmjs.org" },
  { label: "questo computer", url: "http://localhost:4873" },
];

/** Where the store and the updates come from. */
export function RegistryForm({ registry, reachable }: { registry: string; reachable: boolean }) {
  const [value, setValue] = useState(registry);
  const save = useRuntimeMutation((url: string) => postJson("/api/settings", { registry: url }, "PUT"));
  const others = PRESETS.filter(({ url }) => url !== registry);

  return <Section title="Registro dei plugin" hint="Da qui arrivano lo Store e gli aggiornamenti.">
    <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); save.mutate(value); }}>
      <Input type="url" required value={value} aria-label="Indirizzo del registro" onChange={(event) => setValue(event.target.value)} className="min-w-0 flex-1 basis-64" />
      <Button type="submit" variant="outline" disabled={save.isPending || value === registry} className="h-10">{save.isPending ? "Salvataggio…" : "Salva"}</Button>
    </form>
    {reachable ? null : <Notice tone="error" className="mt-2">Il registro non risponde.</Notice>}
    {save.error ? <Notice tone="error" className="mt-2">{save.error.message}</Notice> : null}
    <p className="mt-2 flex flex-wrap gap-x-4 text-sm">
      {others.map(({ label, url }) => <button key={url} type="button" disabled={save.isPending} onClick={() => save.mutate(url)} className="rounded-md font-[550] text-primary hover:underline hover:underline-offset-[3px]">Usa {label}</button>)}
    </p>
  </Section>;
}
