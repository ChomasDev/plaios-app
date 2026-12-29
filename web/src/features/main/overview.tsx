import { ArrowRight, ArrowUpRight, CircleAlert, Plus, Star } from "lucide-react";
import { useState } from "react";

import { mainHref } from "../../app/routes.js";
import { useTelemetry } from "../../shared/api.js";
import { panelIcon } from "../../shared/kind-icons.js";
import type { AgentRunDto } from "../../shared/types.js";
import { kindNames, overview, type Panel } from "./main-model.js";

interface OverviewProps {
  panels: readonly Panel[];
  loading: boolean;
  failed: boolean;
  onPin(id: string): void;
}

const localDate = new Intl.DateTimeFormat("it-IT", { dateStyle: "medium", timeStyle: "medium" });

export function Overview({ panels, loading, failed, onPin }: OverviewProps) {
  const { data } = useTelemetry();
  const items = overview(panels);
  const attention = items.filter((panel) => panel.status === "attention");
  const regular = items.filter((panel) => panel.status !== "attention");
  const active = panels.filter((panel) => panel.component.enabled && !panel.component.runtimeError);
  const missingOwner = !loading && !failed && panels.some((item) => item.component.contributesToMain)
    && !panels.some((item) => item.summary);

  return <>
    <div className="main-heading">
      <h1>Panoramica</h1>
      <a className="main-new" href="#chat">Apri chat <ArrowUpRight size={17} /></a>
    </div>

    <div className="main-activity">
      <div>
        <h2>Attività dell’agente</h2>
        <p>{active.length} di {panels.length} componenti attivi</p>
      </div>
      {data && data.runs.recent.length > 0 ? <RecentActivity recent={data.runs.recent} />
        : <div className="main-idle">
          <span>{data ? "In attesa della prima richiesta" : "Caricamento attività…"}</span>
          <a href="#components">Gestisci componenti <ArrowRight size={15} /></a>
        </div>}
    </div>

    {failed ? <p className="main-warning" role="alert">Non riesco ad aggiornare i riepiloghi. Puoi aprire i singoli plugin dall’elenco.</p> : null}
    {missingOwner ? <p className="main-warning">Per vedere i riepiloghi personali imposta <code>AGENT_OS_USER_ID</code> nell’ambiente del servizio e ricarica PLAIOS.</p> : null}

    {attention.length ? <section className="main-section">
      <h2><CircleAlert size={18} /> Da controllare <span>{attention.length}</span></h2>
      <div className="main-attention">
        {attention.map((panel) => <Summary key={panel.component.instanceId} panel={panel} onPin={onPin} />)}
      </div>
    </section> : null}

    {regular.length ? <section className="main-section">
      <h2>I tuoi plugin <span>{regular.length}</span></h2>
      <div className="main-grid">
        {regular.map((panel) => <Summary key={panel.component.instanceId} panel={panel} onPin={onPin} />)}
      </div>
    </section> : null}

    {!items.length && !failed ? <section className="main-starter">
      <h2>{loading ? "Caricamento plugin…" : panels.length ? "Crea la tua panoramica" : "Aggiungi il primo plugin"}</h2>
      {!loading && panels.length > 0 ? <p>Apri un plugin e seleziona la stella per tenerlo qui. I plugin con un riepilogo compaiono automaticamente.</p> : null}
      {!loading ? <a href="#store"><Plus size={16} /> Apri Store</a> : null}
    </section> : null}

    {panels.length > items.length ? <footer className="main-footer">
      <span>Tutti i {panels.length} componenti sono disponibili nell’elenco dei plugin.</span>
      <a href="#components">Apri Build <ArrowRight size={15} /></a>
    </footer> : null}
  </>;
}

function Summary({ panel, onPin }: { panel: Panel; onPin(id: string): void }) {
  const { component, title, pinned, summary, status } = panel;
  const Icon = panelIcon(component.kind, summary?.icon);
  const values = summary?.metrics?.slice(0, 3) ?? [];
  const metrics = values.every(({ value }) => value === 0 || value === "0") && status === "idle" ? [] : values;
  const preview = summary?.items?.[0];
  const detail = preview?.time ? <>
    {preview.time.label ? preview.time.label + " " : null}
    <time dateTime={preview.time.at} title={localDate.resolvedOptions().timeZone}>
      {localDate.format(new Date(preview.time.at))}
    </time>
  </> : preview?.detail;
  const fault = component.runtimeError || component.webPortError;
  const description = fault || preview?.title || summary?.description || (!metrics.length && component.description);

  return <article className="main-summary" data-state={status}>
    <a className="main-summary-link" href={mainHref(component.instanceId)}>
      <div className="main-summary-heading">
        <Icon size={18} />
        <h3>{title}</h3>
        {status === "busy" ? <span>In corso</span> : null}
        {status === "off" ? <span>Disattivato</span> : null}
      </div>
      {panel.duplicate ? <p className="main-detail">{component.instanceId}</p> : null}
      {description ? <p title={description}>{description}</p> : null}
      {detail && !fault ? <p className="main-detail">{detail}</p> : null}
      {metrics.length ? <dl>
        {metrics.map((metric, index) => <div key={index}>
          <dt>{metric.label}</dt><dd>{metric.value}</dd>
        </div>)}
      </dl> : <div className="main-type">{kindNames[component.kind]} <ArrowRight size={15} /></div>}
    </a>
    <button className="main-touch main-pin" onClick={() => onPin(component.instanceId)} aria-pressed={pinned} aria-label={"Preferito · " + title} title="Preferito">
      <Star size={16} fill={pinned ? "currentColor" : "none"} />
    </button>
  </article>;
}

function RecentActivity({ recent }: { recent: readonly AgentRunDto[] }) {
  const [picked, setPicked] = useState<string>();
  const runs = recent.slice(0, 24).reverse();
  const current = runs.find((run) => run.at === picked) ?? recent[0]!;
  const peak = Math.max(1, ...runs.map((run) => run.durationMs));

  return <div className="main-turns">
    <div className="main-bars" role="group" aria-label="Durata delle richieste recenti. Seleziona una barra per i dettagli.">
      {runs.map((run, index) => <button
        key={run.at + index}
        type="button"
        aria-label={turnLabel(run)}
        aria-pressed={current === run}
        data-failed={!run.ok}
        title={turnLabel(run)}
        onClick={() => setPicked(run.at)}
      >
        <i style={{ height: Math.max(8, run.durationMs * 100 / peak) + "%" }} />
      </button>)}
    </div>
    <div className="main-turn-detail" aria-live="polite">
      <strong>{current.channel} · {duration(current.durationMs)}</strong>
      <span>{time(current)} · {current.ok ? "Completata" : "Errore"} · {current.toolCalls === 1 ? "1 strumento" : (current.toolCalls ?? 0) + " strumenti"}</span>
    </div>
  </div>;
}

function time(run: AgentRunDto) {
  return new Date(run.at).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
}

function duration(ms: number) {
  if (ms < 1) return "< 1 ms";
  if (ms < 1_000) return Math.round(ms) + " ms";

  return (ms / 1000).toLocaleString("it-IT", { maximumFractionDigits: 2 }) + " s";
}

function turnLabel(run: AgentRunDto) {
  return [time(run), run.channel, duration(run.durationMs), run.ok ? "Completata" : "Errore"].join(" · ");
}
