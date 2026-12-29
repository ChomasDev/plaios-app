/// <reference types="vite/client" />
import { keepPreviousData, skipToken, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

import type { RuntimeComponentDto } from "../../shared/types.js";
import { useComponentData } from "../surface/use-component-data.js";
import { cameraFeed, selectCameras, type Camera } from "./camera-model.js";
import { isHomeAssistant } from "./voice-navigation.js";
import styles from "./cameras.css?inline";

interface Props {
  component?: RuntimeComponentDto;
  filter: string;
  paused: boolean;
  onFilter: (name: string) => void;
  onKeyDown: (event: KeyboardEvent) => void;
}

// Only static markup and bundled styles enter srcDoc. The authenticated parent owns all requests.
const frame = `<!doctype html><html lang="it"><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'">
<style>${styles}</style></head><body><main></main></body></html>`;

function subscribeVisibility(change: () => void) {
  document.addEventListener("visibilitychange", change);
  return () => document.removeEventListener("visibilitychange", change);
}

export function Cameras({ onKeyDown, ...props }: Props) {
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const visible = useSyncExternalStore(subscribeVisibility, () => !document.hidden);
  useEffect(() => {
    const doc = root?.ownerDocument;
    doc?.addEventListener("keydown", onKeyDown);
    return () => doc?.removeEventListener("keydown", onKeyDown);
  }, [root, onKeyDown]);

  return <>
    <iframe title="Telecamere" srcDoc={frame} sandbox="allow-same-origin" referrerPolicy="no-referrer"
      allow="camera 'none'; microphone 'none'; geolocation 'none'"
      onLoad={(event) => setRoot(event.currentTarget.contentDocument?.querySelector("main") ?? null)} />
    {root && visible && createPortal(<Gallery {...props} />, root)}
  </>;
}

function Gallery({ component, filter, onFilter, paused }: Omit<Props, "onKeyDown">) {
  if (!component || !isHomeAssistant(component)) {
    return <Notice text="Installa Home Assistant per vedere le telecamere." />;
  }
  if (!component.enabled) return <Notice text="Attiva Home Assistant per vedere le telecamere." />;
  if (!component.hasDataBridge) return <Notice text="Verifica la configurazione di Home Assistant." />;
  return <ConnectedGallery key={component.instanceId} component={component} paused={paused} filter={filter} onFilter={onFilter} />;
}

function ConnectedGallery({ component, filter, onFilter, paused }: Required<Omit<Props, "onKeyDown">>) {
  const { data, isPending, isError, isPaused, refetch } = useComponentData(component);
  // Rediscover unavailable or newly added cameras without refreshing the dashboard for each still.
  useEffect(() => {
    if (paused) return;
    const timer = setInterval(() => void refetch({ cancelRefetch: false }), 30_000);
    return () => clearInterval(timer);
  }, [refetch, paused]);
  const retry = () => void refetch();
  if (isError || isPaused) return <Notice text="Impossibile caricare le telecamere." retry={retry} />;
  if (isPending) return <Notice text="Cerco le telecamere…" />;

  const feed = cameraFeed(data);
  if (feed.status === "offline") return <Notice text="Home Assistant non è raggiungibile." retry={retry} />;
  if (feed.status !== "ready") return <Notice text="Il plugin Home Assistant non supporta le immagini delle telecamere." />;
  if (!feed.cameras.length) return <Notice text="Nessuna telecamera disponibile. Controlla che il plugin includa il dominio «camera»." retry={retry} />;
  const cameras = selectCameras(feed.cameras, filter);
  if (!cameras.length) return <Notice text="Nessuna telecamera corrisponde alla richiesta." reset={() => onFilter("")} />;
  const full = cameras.length === 1 && !!filter.trim();
  return <div className="gallery" data-count={cameras.length}>
    {cameras.map((camera) => <CameraTile key={camera.entityId} instanceId={component.instanceId} camera={camera}
      paused={paused} full={full} select={() => onFilter(full ? "" : camera.entityId)} />)}
  </div>;
}

function Notice({ text, retry, reset }: { text: string; retry?: () => void; reset?: () => void }) {
  return <div className="notice">
    <p role="status">{text}</p>
    {retry && <button type="button" onClick={retry}>Riprova</button>}
    {reset && <button type="button" onClick={reset}>Torna alla griglia</button>}
  </div>;
}

const time = new Intl.DateTimeFormat("it-IT", { timeStyle: "medium" });

function CameraTile({ camera, instanceId, full, paused, select }: {
  camera: Camera; instanceId: string; full: boolean; paused: boolean; select: () => void;
}) {
  const tile = useRef<HTMLButtonElement>(null);
  const [inView, setInView] = useState(false);
  const [brokenAt, setBrokenAt] = useState<string>();
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setInView(entry!.isIntersecting));
    observer.observe(tile.current!);
    return () => observer.disconnect();
  }, []);

  const size = full ? "full" : "card";
  const { snapshot, entityId, name } = camera;
  const still = useQuery({
    queryKey: ["voice-camera", instanceId, entityId, size],
    queryFn: snapshot ? async ({ signal }) => {
      const result = await snapshot(size);
      signal.throwIfAborted();
      return result;
    } : skipToken,
    enabled: !paused && inView && !!snapshot,
    placeholderData: keepPreviousData,
    refetchInterval: 8_000,
    gcTime: 0,
    retry: false,
  });
  const frame = still.data;
  const status = !snapshot ? "Non in linea" : still.isError || still.isPaused || (frame && brokenAt === frame.at)
    ? "Immagine non disponibile" : !frame ? "Connessione…" : undefined;
  return <button ref={tile} type="button" className="tile" disabled={!snapshot && !full}
    aria-expanded={full} aria-description={status} aria-label={full ? `${name} · Torna alla griglia` : `Mostra ${name}`} onClick={select}>
    {!status && frame && <img alt="" draggable={false} src={frame.image} onError={() => setBrokenAt(frame.at)} />}
    <span className="caption">
      <span className="name">{name}</span>
      {status ? <span className="status">{status}</span>
        : frame && <time dateTime={frame.at}>{time.format(new Date(frame.at))}</time>}
    </span>
  </button>;
}
