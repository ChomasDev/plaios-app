import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft, ArrowUpRight, AudioLines, CircleAlert, History, LayoutGrid, Menu, MessageCircle,
  Orbit, Package, PanelLeftClose, PanelLeftOpen, RefreshCw, Search, Settings, Star, X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { mainHref, standaloneHref } from "../../app/routes.js";
import { ThemeToggle } from "../../app/theme-toggle.js";
import { panelIcon } from "../../shared/kind-icons.js";
import type { RuntimeComponentDto } from "../../shared/types.js";
import { EnabledSwitch } from "../build/enabled-switch.js";
import { Surface } from "../surface/surface.js";
import { TOGGLE_KINDS } from "../../shared/types.js";
import { filterPanels, kindNames, panelsFor, type Filter, type Panel } from "./main-model.js";
import { useMainEntries } from "./use-main-entries.js";
import { Overview } from "./overview.js";
import "./main.css";

const PIN_KEY = "plaios.main.pins.v1";
const controls = [
  ["#chat", "Chat", MessageCircle],
  ["#canvas", "Canvas", Orbit],
  ["#voce", "Voce", AudioLines],
  ["#history", "Cronologia", History],
  ["#components", "Build", LayoutGrid],
  ["#store", "Store", Package],
  ["#settings", "Impostazioni", Settings],
] as const;

interface MainProps {
  components: RuntimeComponentDto[];
  selectedId?: string;
  theme: { dark: boolean; setDark(next: boolean): void };
}

function readPins(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(PIN_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export function MainView({ components, selectedId, theme }: MainProps) {
  const [pins, setPins] = useState(readPins);
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [collapsed, setCollapsed] = useState(false);
  const [mobile, setMobile] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const shell = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const client = useQueryClient();
  const summaries = useMainEntries();

  const panels = panelsFor(components, summaries.data ?? [], pins);
  const selected = panels.find((item) => item.component.instanceId === selectedId);
  const attention = panels.filter((item) => item.status === "attention");
  const visible = filterPanels(panels, search, filter);
  const pinned = visible.filter((item) => item.pinned);
  const others = visible.filter((item) => !item.pinned);

  useEffect(() => {
    setMobile(false);
    scroll.current?.scrollTo(0, 0);
  }, [selectedId]);

  useEffect(() => {
    const narrow = matchMedia("(max-width: 760px)");
    const resetDrawer = () => setMobile(false);
    narrow.addEventListener("change", resetDrawer);

    return () => narrow.removeEventListener("change", resetDrawer);
  }, []);

  useEffect(() => {
    if (!mobile) return;

    const opener = menuButton.current;
    searchField.current?.focus();

    return () => opener?.focus({ preventScroll: true });
  }, [mobile]);

  useEffect(() => {
    function shortcuts(event: KeyboardEvent) {
      if (shell.current?.closest("[inert]")) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCollapsed(false);
        setMobile(matchMedia("(max-width: 760px)").matches);
        requestAnimationFrame(() => searchField.current?.select());
      }

      if (event.key === "Escape" && mobile) setMobile(false);
    }

    window.addEventListener("keydown", shortcuts);
    return () => window.removeEventListener("keydown", shortcuts);
  }, [mobile]);

  function pin(id: string) {
    const next = pins.includes(id) ? pins.filter((item) => item !== id) : [...pins, id];

    setPins(next);
    try {
      localStorage.setItem(PIN_KEY, JSON.stringify(next));
    } catch {
      // Private browsing may disable storage. Session pins still work.
    }
  }

  function refresh() {
    for (const key of ["main", "runtime", "telemetry"]) void client.invalidateQueries({ queryKey: [key] });
  }

  function row({ component, title, status, duplicate, summary }: Panel) {
    const id = component.instanceId;
    const Icon = panelIcon(component.kind, summary?.icon);
    const kind = duplicate ? id : kindNames[component.kind];
    const subtitle = [kind === title ? undefined : kind, component.webPort].filter(Boolean).join(" · ");

    return <a
      href={mainHref(id)}
      title={id}
      className="main-row"
      key={id}
      aria-current={id === selectedId ? "page" : undefined}
      onClick={() => setMobile(false)}
    >
      <Icon aria-hidden="true" size={16} />
      <span>{title}{subtitle ? <small>{subtitle}</small> : null}</span>
      <Indicator status={status} />
    </a>;
  }

  return <div ref={shell} className="main-shell" data-collapsed={collapsed} data-drawer={mobile}>
    <header className="main-header" inert={mobile}>
      <button ref={menuButton} className="main-touch main-mobile" aria-label="Apri elenco plugin" aria-expanded={mobile} onClick={() => setMobile(true)}><Menu size={19} /></button>
      <a href="#main" className="main-brand" aria-label="PLAIOS Main" onClick={() => setMobile(false)}>
        <svg aria-hidden="true" width="31" height="31" viewBox="0 0 32 32" fill="none">
          <rect x="1" y="1" width="30" height="30" rx="9" fill="currentColor" />
          <path d="M8 21V10.5A1.5 1.5 0 0 1 9.5 9H19a5 5 0 0 1 0 10h-5m0-5h5m-5 5v5" stroke="var(--m-paper)" strokeWidth="2.4" strokeLinecap="round" />
        </svg>
        <span>plaios</span>
      </a>
      <nav aria-label="Sezioni">
        <a href="#main" aria-current={selectedId ? "location" : "page"}>Main</a>
        {controls.slice(0, 3).map(([href, label, Icon]) =>
          <a href={href} key={href}><Icon size={16} aria-hidden="true" />{label}</a>,
        )}
      </nav>
      <div className="main-tools">
        {controls.slice(3).map(([href, label, Icon]) =>
          <a key={href} href={href} className="main-touch" title={label} aria-label={label}><Icon size={18} /></a>,
        )}
        <ThemeToggle dark={theme.dark} onChange={theme.setDark} />
      </div>
    </header>
    {mobile ? <button className="main-shade" aria-label="Chiudi elenco" onClick={() => setMobile(false)} /> : null}
    <aside className="main-directory" aria-label="Plugin" role={mobile ? "dialog" : undefined} aria-modal={mobile || undefined}>
      <div className="main-group-title">
        <strong>Plugin <span>{panels.length}</span></strong>
        <button className="main-touch main-wide" aria-label="Riduci elenco" onClick={() => setCollapsed(true)}><PanelLeftClose size={17} /></button>
        <button className="main-touch main-mobile" aria-label="Chiudi elenco plugin" onClick={() => setMobile(false)}><X size={19} /></button>
      </div>
      <label className="main-search">
        <Search size={16} />
        <input ref={searchField} type="search" aria-label="Cerca plugin" placeholder="Cerca plugin" value={search}
          onChange={(event) => setSearch(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && visible.length > 0) {
              location.hash = mainHref((pinned[0] ?? others[0])!.component.instanceId);
              setMobile(false);
            }
          }}
        />
        {!search ? <kbd>⌘ K</kbd> : null}
      </label>
      <div className="main-filters" role="group" aria-label="Filtra plugin">
        <button aria-pressed={filter === "all"} onClick={() => setFilter("all")}>Tutti</button>
        <button aria-pressed={filter === "pinned"} onClick={() => setFilter("pinned")}><Star size={13} /> Preferiti</button>
        <button aria-pressed={filter === "attention"} onClick={() => setFilter("attention")}><CircleAlert size={13} /> Avvisi {attention.length}</button>
      </div>
      <div className="main-index">
        {pinned.map(row)}
        {pinned.length && others.length ? <hr /> : null}
        {others.map(row)}
        {!panels.length ? <p>Installa il primo plugin dallo <a href="#store">Store</a>.</p> : null}
        {panels.length > 0 && !visible.length ? <p>{filter === "pinned" && !search
          ? "Seleziona la stella in un plugin per tenerlo qui."
          : filter === "attention" && !search ? "Nessun avviso attivo." : "Nessun plugin trovato."}</p> : null}
      </div>
      <nav className="main-mobile main-drawer-links">
        {controls.slice(3).map(([href, label, Icon]) => <a key={href} href={href}><Icon size={16} />{label}</a>)}
      </nav>
    </aside>
    <div className="main-work" ref={scroll} inert={mobile}>
      <div className="main-content" key={selectedId ?? "overview"}>
        <div className="main-crumbs">
          {collapsed ? <button className="main-touch main-wide" aria-label="Espandi elenco" onClick={() => setCollapsed(false)}><PanelLeftOpen size={18} /></button> : null}
          {selectedId ? <a href="#main"><ArrowLeft size={16} /> Panoramica</a> : <span>{today()}</span>}
          <div className="main-utils">
            {selected ? <PanelActions panel={selected} togglePin={pin} /> : <button
              onClick={refresh}
              disabled={summaries.isFetching}
              aria-label="Aggiorna Main"
              className="main-touch"
              title="Aggiorna Main"
            ><RefreshCw size={16} /></button>}
          </div>
        </div>

        {selected ? <PanelBody component={selected.component} /> : selectedId ? <p role="alert">Il plugin richiesto non è disponibile.</p>
          : <Overview panels={panels} loading={summaries.isPending} failed={summaries.isError} onPin={pin} />}
      </div>
    </div>
  </div>;
}

function today() {
  const date = new Date().toLocaleDateString("it-IT", { weekday: "long", day: "numeric", month: "long" });
  return date.slice(0, 1).toUpperCase() + date.slice(1);
}

function Indicator({ status }: Pick<Panel, "status">) {
  const names = { ok: "Attivo", busy: "In corso", attention: "Attenzione", idle: "Disponibile", off: "Disattivato" };

  return <i className="main-dot" data-state={status} title={names[status]} aria-label={names[status]} role="img" />;
}

function PanelActions({ panel, togglePin }: { panel: Panel; togglePin(id: string): void }) {
  const { component, pinned } = panel;
  const id = component.instanceId;
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname);
  const alias = local && component.webPort && !component.webPortError;

  return <>
    <button className="main-touch" title="Preferito" aria-label="Preferito" aria-pressed={pinned} onClick={() => togglePin(id)}>
      <Star size={17} fill={pinned ? "currentColor" : "none"} />
    </button>
    <a className="main-touch" title="Gestisci in Build" aria-label="Gestisci in Build" href={"#component/" + encodeURIComponent(id)}><Settings size={17} /></a>
    <a className="main-external" title="Apri in un’altra finestra" target="_blank" rel="noopener noreferrer"
      href={alias ? "http://127.0.0.1:" + component.webPort + "/" : standaloneHref(id)}>
      {alias ? "Porta " + component.webPort : "Apri"} <ArrowUpRight size={15} />
    </a>
  </>;
}

export function PanelBody({ component }: { component: RuntimeComponentDto }) {
  return <div className="main-surface" data-instance-id={component.instanceId}>
    {component.webPortError ? <p className="main-warning" role="alert">{component.webPortError}. Il pannello resta disponibile qui.</p> : null}
    {component.runtimeError ? <p className="main-warning" role="alert">{component.runtimeError}</p> : null}
    {!component.enabled ? <div className="main-switch">
      <span>Questo plugin è disattivato.</span>
      {TOGGLE_KINDS.includes(component.kind) ? <EnabledSwitch component={component} /> : null}
    </div> : null}
    {component.web ? <Surface key={component.instanceId} component={component} /> : <p>Questo componente non ha una pagina.</p>}
  </div>;
}
