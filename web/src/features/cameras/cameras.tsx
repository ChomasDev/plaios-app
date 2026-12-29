import { Button } from "@plaios/microfrontend";
import { keepPreviousData, skipToken, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import type { RuntimeComponentDto } from "../../shared/types.js";
import { useComponentData } from "../surface/use-component-data.js";
import { cameraFeed, hasCameras, selectCameras, type Camera } from "./camera-model.js";
import "./cameras.css";

const DISCOVER_MS = 30_000;
const STILL_MS = 8_000;
const time = new Intl.DateTimeFormat("it-IT", { timeStyle: "medium" });

interface Props {
  component: RuntimeComponentDto;
  /** A camera id, or a place as someone says it. Empty shows them all. */
  filter: string;
  onFilter(filter: string): void;
}

/** Every camera of the house, or the one asked for. */
export function Cameras(props: Props) {
  const { component } = props;
  if (!hasCameras(component)) return <Message text="Installa Home Assistant per vedere le telecamere." />;
  if (!component.enabled) return <Message text="Attiva Home Assistant per vedere le telecamere." />;
  if (!component.hasDataBridge) return <Message text="Verifica la configurazione di Home Assistant." />;

  return <Gallery {...props} />;
}

function Gallery({ component, filter, onFilter }: Props) {
  const isVisible = useSyncExternalStore(subscribeVisibility, () => !document.hidden);
  const { data, isPending, isError, isPaused, refetch } = useComponentData(component);

  // Finds new or returning cameras without asking for the whole house at every still.
  useEffect(() => {
    if (!isVisible) return;

    const timer = setInterval(() => void refetch({ cancelRefetch: false }), DISCOVER_MS);
    return () => clearInterval(timer);
  }, [refetch, isVisible]);

  const retry = <Button variant="outline" onClick={() => void refetch()}>Riprova</Button>;
  if (isError || isPaused) return <Message text="Non riesco a caricare le telecamere.">{retry}</Message>;
  if (isPending) return <Message text="Cerco le telecamere…" />;

  const feed = cameraFeed(data);
  if (feed.status === "offline") return <Message text="Home Assistant non è raggiungibile.">{retry}</Message>;
  if (feed.status !== "ready") return <Message text="Questa versione di Home Assistant non manda le immagini delle telecamere." />;
  if (!feed.cameras.length) return <Message text="Nessuna telecamera disponibile. Controlla che il plugin includa il dominio «camera».">{retry}</Message>;

  const cameras = selectCameras(feed.cameras, filter);
  if (!cameras.length) return <Message text="Nessuna telecamera con questo nome."><Button variant="outline" onClick={() => onFilter("")}>Mostra tutte</Button></Message>;

  const isSingle = cameras.length === 1 && filter.trim() !== "";

  return <div className="cameras" data-count={cameras.length}>
    {cameras.map((camera) => <CameraTile
      key={camera.entityId}
      instanceId={component.instanceId}
      camera={camera}
      isPaused={!isVisible}
      isSingle={isSingle}
      onSelect={() => onFilter(isSingle ? "" : camera.entityId)}
    />)}
  </div>;
}

function Message({ text, children }: { text: string; children?: ReactNode }) {
  return <div className="grid h-full place-content-center justify-items-center gap-4 p-6 text-center text-muted-foreground">
    <p role="status" className="max-w-[34ch]">{text}</p>
    {children}
  </div>;
}

function CameraTile({ camera, instanceId, isSingle, isPaused, onSelect }: {
  camera: Camera; instanceId: string; isSingle: boolean; isPaused: boolean; onSelect(): void;
}) {
  const tile = useRef<HTMLButtonElement>(null);
  const [isInView, setInView] = useState(false);
  const [brokenAt, setBrokenAt] = useState<string>();
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setInView(entry!.isIntersecting));
    observer.observe(tile.current!);

    return () => observer.disconnect();
  }, []);

  const size = isSingle ? "full" : "card";
  const { snapshot, entityId, name } = camera;
  const still = useQuery({
    queryKey: ["voice-camera", instanceId, entityId, size],
    queryFn: snapshot ? async ({ signal }) => {
      const result = await snapshot(size);
      signal.throwIfAborted();

      return result;
    } : skipToken,
    enabled: !isPaused && isInView && !!snapshot,
    placeholderData: keepPreviousData,
    refetchInterval: STILL_MS,
    gcTime: 0,
    retry: false,
  });

  const frame = still.data;
  const isBroken = still.isError || still.isPaused || (frame !== undefined && brokenAt === frame.at);
  const status = !snapshot ? "Non in linea" : isBroken ? "Immagine non disponibile" : frame ? undefined : "Si collega…";

  return <button
    ref={tile}
    type="button"
    className="camera"
    disabled={!snapshot && !isSingle}
    aria-expanded={isSingle}
    aria-description={status}
    aria-label={isSingle ? `${name}. Torna a tutte` : `Mostra ${name}`}
    onClick={onSelect}
  >
    {!status && frame ? <img alt="" draggable={false} src={frame.image} onError={() => setBrokenAt(frame.at)} /> : null}
    <span className="camera-caption">
      <span>{name}</span>
      {status ? <small>{status}</small> : frame ? <time dateTime={frame.at}>{time.format(new Date(frame.at))}</time> : null}
    </span>
  </button>;
}

function subscribeVisibility(onChange: () => void): () => void {
  document.addEventListener("visibilitychange", onChange);

  return () => document.removeEventListener("visibilitychange", onChange);
}
