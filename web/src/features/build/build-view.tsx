import { Plus } from "lucide-react";
import { useState } from "react";

import { useHostSettings } from "../../shared/api.js";
import { componentHealth, kindLabels } from "../../shared/health.js";
import { CORE_KINDS, TOGGLE_KINDS, type InterfaceKind, type RuntimeComponentDto, type RuntimeSlotDto } from "../../shared/types.js";
import { Page } from "../../shared/ui/page.js";
import { SearchField } from "../../shared/ui/search-field.js";
import { Section } from "../../shared/ui/section.js";
import { appsFor, searchApps, type App } from "../apps/apps-model.js";
import { useMainEntries } from "../apps/use-apps.js";
import { ComponentRow } from "./component-row.js";
import { ReplaceSelect } from "./replace-select.js";
import { STAGES, type StageSpec } from "./stages.js";

/** Everything installed, by what it does. What needs attention comes first. */
export function BuildView({ components }: { components: RuntimeComponentDto[] }) {
  const [search, setSearch] = useState("");
  const slots = useHostSettings().data?.slots ?? [];
  const apps = appsFor(components, useMainEntries().data ?? [], []);
  const isSearching = search.trim() !== "";
  const found = isSearching ? searchApps(apps, search) : [];
  const broken = apps.filter(({ component }) => componentHealth(component) === "error");

  return <Page title="Componenti" isTitled={false}>
    <div className="mb-7 flex"><SearchField label="Cerca un componente" value={search} onChange={setSearch} /></div>
    {isSearching ? <List apps={found} empty="Nessun componente con questo nome." withKind />
      : <>
        {broken.length ? <Section title="Da controllare"><List apps={broken} withKind /></Section> : null}
        {STAGES.map((stage) => <Stage key={stage.title} stage={stage} apps={apps.filter(({ component }) => stage.kinds.includes(component.kind))} slots={slots} />)}
      </>}
  </Page>;
}

function Stage({ stage, apps, slots }: { stage: StageSpec; apps: App[]; slots: RuntimeSlotDto[] }) {
  const addable = stage.kinds.filter((kind) => TOGGLE_KINDS.includes(kind) && !CORE_KINDS.includes(kind));
  const own = slots.filter(({ kind }) => stage.kinds.includes(kind));

  return <Section title={stage.title} hint={stage.hint} aside={addable[0] ? <AddLink kind={addable[0]} /> : null}>
    <List apps={apps} slots={own} withKind={stage.kinds.length > 1} />
    <ReplaceSelect slots={own} />
  </Section>;
}

function List({ apps, slots = [], withKind, empty }: { apps: App[]; slots?: RuntimeSlotDto[]; withKind?: boolean; empty?: string }) {
  if (!apps.length) return empty ? <p className="text-muted-foreground">{empty}</p> : null;

  const isAmbiguous = ({ title, component }: App) => apps.filter((other) => other.title === title && other.component.kind === component.kind).length > 1;

  return <ul className="divide-y">
    {apps.map((app) => <ComponentRow
      key={app.component.instanceId}
      app={app}
      slot={slots.find(({ kind }) => kind === app.component.kind)}
      withKind={withKind}
      withId={isAmbiguous(app)}
    />)}
  </ul>;
}

function AddLink({ kind }: { kind: InterfaceKind }) {
  return <a href={`#store/${encodeURIComponent(kind)}`} aria-label={`Aggiungi: ${kindLabels[kind]}`} className="flex items-center gap-1 text-sm font-[550] text-primary hover:underline hover:underline-offset-[3px]">
    <Plus aria-hidden="true" className="size-[15px]" />Aggiungi
  </a>;
}
