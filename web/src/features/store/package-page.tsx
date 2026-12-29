import { Button, Empty, Facts, Notice } from "@plaios/microfrontend";
import { useState } from "react";

import { postJson, usePackageDetail, useRuntimeMutation } from "../../shared/api.js";
import { formatBytes } from "../../shared/format.js";
import { kindLabels } from "../../shared/health.js";
import { CORE_KINDS, type RuntimeComponentDto, type StorePackageDetailDto } from "../../shared/types.js";
import { BackLink } from "../../shared/ui/back-link.js";
import { Hint } from "../../shared/ui/hint.js";
import { Section } from "../../shared/ui/section.js";
import { appsFor } from "../apps/apps-model.js";
import { useMainEntries } from "../apps/use-apps.js";
import { ComponentRow } from "../build/component-row.js";
import { Markdown } from "../chat/markdown.js";
import { formatAge } from "./package-format.js";
import { useHostRestart } from "./use-host-restart.js";
import { usePackageTitles } from "./use-package-titles.js";
import { VersionSelect } from "./version-select.js";

/** One plugin: what it does, and every way to act on it once it is installed. */
export function PackagePage({ name, components }: { name: string; components: RuntimeComponentDto[] }) {
  const detail = usePackageDetail(name);
  const entries = useMainEntries().data ?? [];
  const item = detail.data;
  const title = usePackageTitles()(name);
  const own = appsFor(components, entries, []).filter(({ component }) => component.packageName === name);

  return <div className="mx-auto w-full max-w-3xl min-w-0 px-3 pt-4 pb-28 sm:px-6">
    <BackLink href="#store" label="Store" />
    <header className="mt-3">
      <h1 className="text-[26px] leading-[1.15] font-[650] tracking-[-0.028em] [overflow-wrap:anywhere]">{title}</h1>
      {item?.description ? <p className="mt-1.5 max-w-[60ch] text-muted-foreground">{item.description}</p> : null}
    </header>
    {detail.isPending ? <div className="mt-4"><Hint>Leggo il pacchetto…</Hint></div> : null}
    {detail.isError ? <Empty title="Non riesco a leggere questo pacchetto">{detail.error.message}</Empty> : null}
    {item ? <>
      {/* Once a version is installed, the choice starts again from there. */}
      <Actions key={item.installedVersion} item={item} title={title} instanceIds={own.map(({ component }) => component.instanceId)} />
      {own.length ? <Section title="Componenti"><ul className="divide-y">
        {own.map((app) => <ComponentRow key={app.component.instanceId} app={app} withKind withId={own.length > 1} />)}
      </ul></Section> : null}
      <Details item={item} />
      {item.readme ? <article className="mt-9 border-t pt-7"><Markdown document text={item.readme} /></article> : null}
    </> : null}
  </div>;
}

function Actions({ item, title, instanceIds }: { item: StorePackageDetailDto; title: string; instanceIds: string[] }) {
  const [version, setVersion] = useState(item.version);
  const packageName = item.name;
  const install = useRuntimeMutation(() => postJson("/api/store/install", { packageName, version }));
  const change = useHostRestart<{ packageName: string; version: string }>("/api/store/update");
  const restart = useRuntimeMutation(() => postJson("/api/components/restart", { instanceIds }));
  const uninstall = useRuntimeMutation(() => postJson("/api/store/uninstall", { packageName }));

  const isCore = item.kinds.some((kind) => CORE_KINDS.includes(kind));
  const isInstalled = item.installed && version === item.installedVersion;
  const isBusy = [install, change, restart, uninstall].some(({ isPending }) => isPending);
  const error = [install, change, restart, uninstall].find((mutation) => mutation.error)?.error;

  const onInstall = () => {
    if (!item.installed) return install.mutate();
    if (window.confirm(`Installo ${title} ${version}? PLAIOS si riavvia.`)) change.mutate({ packageName, version });
  };

  const onUninstall = () => {
    const warning = isCore ? " È una parte essenziale: senza, PLAIOS può smettere di rispondere finché non ne aggiungi un’altra." : "";
    if (window.confirm(`Vuoi togliere ${title} e la sua configurazione?${warning}`)) uninstall.mutate();
  };

  return <div className="mt-5">
    <div className="flex flex-wrap items-center gap-2">
      <VersionSelect name={packageName} installed={item.installedVersion} latest={item.version} value={version} onChange={setVersion} disabled={isBusy} />
      {isInstalled ? null : <Button disabled={isBusy} onClick={onInstall} className="h-10">{installLabel(item, version, install.isPending || change.isPending)}</Button>}
      {item.installed ? <>
        {instanceIds.length ? <Button variant="ghost" disabled={isBusy} onClick={() => restart.mutate()}>{restart.isPending ? "Riavvio…" : "Riavvia"}</Button> : null}
        <Button variant="ghost" disabled={isBusy} onClick={onUninstall} className="hover:text-destructive">{uninstall.isPending ? "Rimozione…" : "Disinstalla"}</Button>
      </> : null}
    </div>
    {change.isPending ? <p role="status" className="mt-2.5 text-sm text-muted-foreground">Installo e riavvio PLAIOS. La pagina si ricarica da sola.</p> : null}
    {error ? <Notice tone="error" className="mt-2.5">{error.message}</Notice> : null}
  </div>;
}

function installLabel(item: StorePackageDetailDto, version: string, isPending: boolean): string {
  if (isPending) return "Installo…";
  if (!item.installed) return "Installa";
  return version === item.version ? "Aggiorna" : "Installa questa versione";
}

function Details({ item }: { item: StorePackageDetailDto }) {
  const facts = [
    { label: "Pacchetto", value: item.name },
    { label: "Tipo", value: item.kinds.map((kind) => kindLabels[kind]).join(", ") },
    { label: "Pubblicato", value: formatAge(item.updatedAt) },
    { label: "Licenza", value: item.license },
    { label: "Autore", value: item.author },
    { label: "Dimensione", value: item.unpackedSize && formatBytes(item.unpackedSize) },
    { label: "Dipendenze", value: [...item.dependencies, ...item.peerDependencies].join(", ") },
    { label: "Codice", value: externalLink(item.repository) },
    { label: "Sito", value: externalLink(item.homepage) },
  ].filter(({ value }) => value);

  return <details className="mt-9">
    <summary className="w-fit rounded-md font-medium text-muted-foreground hover:text-foreground">Dettagli</summary>
    <Facts items={facts} className="mt-4" />
  </details>;
}

function externalLink(href?: string) {
  return href ? <a href={href} target="_blank" rel="noreferrer noopener" className="text-primary hover:underline">{href.replace(/^https?:\/\//, "")}</a> : undefined;
}
