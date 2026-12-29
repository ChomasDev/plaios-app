import { Notice, Segmented } from "@plaios/microfrontend";
import { useState } from "react";

import type { Theme } from "../../app/use-theme.js";
import { useHostSettings, useRuntime } from "../../shared/api.js";
import { Hint } from "../../shared/ui/hint.js";
import { Page } from "../../shared/ui/page.js";
import { Section } from "../../shared/ui/section.js";
import { ArchitectureDiagram } from "./architecture/architecture-diagram.js";
import { HostVersion } from "./host-version.js";
import { LogView } from "./log-view.js";
import { MachineFacts } from "./machine-facts.js";
import { RegistryForm } from "./registry-form.js";
import { StatusSection } from "./status-section.js";

type Tab = "overview" | "logs" | "map";

const TABS: readonly { value: Tab; label: string }[] = [
  { value: "overview", label: "Panoramica" },
  { value: "logs", label: "Log" },
  { value: "map", label: "Schema" },
];

/** PLAIOS itself: how it looks, how it is doing, which version runs and where. */
export function SystemView({ theme }: { theme: Theme }) {
  const [tab, setTab] = useState<Tab>("overview");
  const components = useRuntime().data?.components ?? [];

  return <Page title="Sistema" isTitled={false} aside={<Segmented label="Sezione" value={tab} options={TABS} onChange={setTab} />}>
    {tab === "overview" ? <Overview theme={theme} /> : null}
    {tab === "logs" ? <LogView /> : null}
    {tab === "map" ? <ArchitectureDiagram components={components} /> : null}
  </Page>;
}

function Overview({ theme }: { theme: Theme }) {
  const { data, error } = useHostSettings();

  return <>
    <StatusSection />
    <Section title="Aspetto">
      <Segmented
        label="Tema"
        value={theme.dark ? "dark" : "light"}
        options={[{ value: "light", label: "Chiaro" }, { value: "dark", label: "Scuro" }]}
        onChange={(value) => theme.setDark(value === "dark")}
      />
    </Section>
    {error ? <Notice tone="error" className="mt-9">Non riesco a leggere le impostazioni. {error.message}</Notice> : null}
    {!data && !error ? <div className="mt-9"><Hint>Leggo le impostazioni…</Hint></div> : null}
    {data ? <>
      <HostVersion key={data.host.current} settings={data} />
      <RegistryForm key={data.registry} registry={data.registry} reachable={data.registryReachable} />
      <MachineFacts settings={data} />
    </> : null}
  </>;
}
