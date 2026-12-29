import { Button, Facts, Notice } from "@plaios/microfrontend";
import { useState } from "react";

import type { HostSettingsDto } from "../../shared/types.js";
import { Section } from "../../shared/ui/section.js";
import { useHostRestart } from "../store/use-host-restart.js";
import { VersionSelect } from "../store/version-select.js";

/** Any published version of PLAIOS can be installed, older ones too. */
export function HostVersion({ settings }: { settings: HostSettingsDto }) {
  const { host, runtimePackages } = settings;
  const [version, setVersion] = useState(host.latest ?? host.current);
  const update = useHostRestart<{ version: string }>("/api/settings/update");
  const restart = useHostRestart<object>("/api/settings/restart");
  const isBusy = update.isPending || restart.isPending;
  const error = update.error ?? restart.error;

  const onRestart = () => {
    if (window.confirm("Vuoi riavviare PLAIOS? Gli agenti al lavoro si fermano.")) restart.mutate({});
  };

  return <Section title="Versione di PLAIOS" hint={host.updateAvailable ? `Usi la ${host.current}. È uscita la ${host.latest}.` : undefined}>
    <form className="flex flex-wrap items-center gap-2" onSubmit={(event) => { event.preventDefault(); update.mutate({ version }); }}>
      <VersionSelect name={host.packageName} installed={host.current} latest={host.latest} value={version} onChange={setVersion} disabled={isBusy} />
      {version === host.current ? null : <Button type="submit" disabled={isBusy} className="h-10">{update.isPending ? "Installo…" : version === host.latest ? "Aggiorna" : "Installa"}</Button>}
      <Button variant="ghost" disabled={isBusy} onClick={onRestart}>Riavvia PLAIOS</Button>
    </form>
    {isBusy ? <p role="status" className="mt-2.5 text-sm text-muted-foreground">PLAIOS si riavvia. La pagina si ricarica da sola.</p> : null}
    {error ? <Notice tone="error" className="mt-2.5">{error.message}</Notice> : null}
    {runtimePackages.length ? <details className="mt-3">
      <summary className="w-fit rounded-md text-sm font-medium text-muted-foreground hover:text-foreground">Pacchetti inclusi</summary>
      <Facts items={runtimePackages.map(({ name, current }) => ({ label: name, value: current }))} className="mt-3" />
    </details> : null}
  </Section>;
}
