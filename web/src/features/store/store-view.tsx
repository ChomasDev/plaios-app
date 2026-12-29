import { Button, Empty, Segmented, Select } from "@plaios/microfrontend";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { requestJson } from "../../shared/api.js";
import { kindLabels } from "../../shared/health.js";
import type { InterfaceKind, StorePackageDto } from "../../shared/types.js";
import { Hint } from "../../shared/ui/hint.js";
import { Page } from "../../shared/ui/page.js";
import { SearchField } from "../../shared/ui/search-field.js";
import { PackageRow } from "./package-row.js";
import { usePackageTitles } from "./use-package-titles.js";

type Shown = "all" | "installed" | "updates";

/** The plugins published to the registry. */
export function StoreView({ initialQuery = "" }: { initialQuery?: string }) {
  // `#store/<kind>`, from "Aggiungi" in the components, opens on that kind.
  const isKind = initialQuery in kindLabels;
  const [query, setQuery] = useState(isKind ? "" : initialQuery);
  const [kind, setKind] = useState<InterfaceKind | "">(isKind ? initialQuery as InterfaceKind : "");
  const [shown, setShown] = useState<Shown>("all");
  const store = useQuery({ queryKey: ["store"], queryFn: () => requestJson<StorePackageDto[]>("/api/store") });

  const titleOf = usePackageTitles();

  const items = (store.data ?? []).map((item) => ({ ...item, title: titleOf(item.name) }))
    .sort((a, b) => a.title.localeCompare(b.title, "it", { sensitivity: "base" }));
  const kinds = [...new Set(items.flatMap((item) => item.kinds))].sort((a, b) => kindLabels[a].localeCompare(kindLabels[b], "it"));
  const updates = items.filter(({ updateAvailable }) => updateAvailable).length;
  const needle = query.trim().toLowerCase();
  const visible = items.filter((item) => (shown === "all" || (shown === "installed" ? item.installed : item.updateAvailable))
    && (!kind || item.kinds.includes(kind))
    && `${item.title} ${item.name} ${item.description ?? ""} ${item.keywords.join(" ")}`.toLowerCase().includes(needle));

  const onReset = () => { setQuery(""); setKind(""); setShown("all"); };

  return <Page title="Store" isTitled={false}>
    <div className="flex flex-wrap gap-2">
      <SearchField label="Cerca un plugin" value={query} onChange={setQuery} />
      <Select value={kind} aria-label="Tipo" onChange={(event) => setKind(event.target.value as InterfaceKind | "")} className="w-48 max-sm:w-full">
        <option value="">Tutti i tipi</option>
        {kinds.map((value) => <option key={value} value={value}>{kindLabels[value]}</option>)}
      </Select>
    </div>
    <Segmented
      label="Quali plugin"
      value={shown}
      onChange={setShown}
      options={[
        { value: "all", label: "Tutti" },
        { value: "installed", label: "Installati" },
        { value: "updates", label: updates ? `Aggiornamenti, ${updates}` : "Aggiornamenti" },
      ]}
      className="mt-3 mb-4"
    />
    {store.isPending ? <Hint>Leggo il registro…</Hint> : null}
    {store.isError ? <Empty title="Il registro non risponde" action={<Button onClick={() => void store.refetch()}>Riprova</Button>}>
      {store.error.message}. L’indirizzo si cambia in <a href="#settings" className="text-primary hover:underline">Sistema</a>.
    </Empty> : null}
    {store.data && !visible.length ? <Nothing shown={shown} onReset={onReset} /> : null}
    <ul className="divide-y">{visible.map((item) => <PackageRow key={item.name} item={item} title={item.title} />)}</ul>
  </Page>;
}

function Nothing({ shown, onReset }: { shown: Shown; onReset(): void }) {
  return <Empty title={shown === "updates" ? "Tutto aggiornato" : "Nessun plugin trovato"} action={<Button variant="outline" onClick={onReset}>Mostra tutti</Button>} />;
}
