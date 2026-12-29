import type { RuntimeComponentDto } from "../../shared/types.js";

export interface Still { image: string; at: string }

export interface Camera {
  entityId: string;
  name: string;
  area?: string;
  snapshot?: (size: "card" | "full") => Promise<Still>;
}

type Feed = { status: "offline" | "unsupported" } | { status: "ready"; cameras: Camera[] };

/** The integrations that can list cameras and take stills. */
export function hasCameras({ packageName, kind, id }: RuntimeComponentDto): boolean {
  return packageName === "@plaios/action-home-assistant" && kind === "action"
    && (id === "home-assistant.action" || id === "home-assistant.jev");
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Project the shared action/Jev bridge onto read-only cameras. Bind each query to a discovered id. */
export function cameraFeed(data: unknown): Feed {
  if (record(data) && data.connected === false) return { status: "offline" };
  if (!record(data) || data.connected !== true || !Array.isArray(data.entities) || !record(data.queries)) {
    return { status: "unsupported" };
  }
  const snapshot = data.queries.snapshot;
  if (typeof snapshot !== "function") return { status: "unsupported" };

  const cameras = new Map<string, Camera>();
  for (const entity of data.entities) {
    if (!record(entity) || entity.domain !== "camera") continue;
    const id = entity.entityId;
    if (typeof id !== "string" || !/^camera\.[a-z0-9_]+$/.test(id) || cameras.has(id)) continue;
    const online = entity.available === true && entity.state !== "unavailable" && entity.state !== "unknown";
    cameras.set(id, {
      entityId: id,
      name: (typeof entity.name === "string" && entity.name.trim()) || id,
      area: typeof entity.area === "string" ? entity.area : undefined,
      snapshot: online ? async (size) => readStill(await snapshot(id, size), id) : undefined,
    });
  }
  return { status: "ready", cameras: Array.from(cameras.values()) };
}

function rasterImage(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const payload = /^data:image\/(?:jpeg|png|webp|avif|gif);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(value)?.[1];
  return !!payload && payload.length % 4 === 0;
}

function readStill(value: unknown, id: string): Still {
  if (!record(value) || value.entityId !== id
    || typeof value.at !== "string" || !Number.isFinite(Date.parse(value.at))
    || !rasterImage(value.image)) {
    throw new Error("Immagine non valida");
  }
  return { image: value.image, at: value.at };
}

function normalize(text: string) {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** An explicit id must match exactly. A spoken place can match several cameras, or none. */
export function selectCameras(cameras: Camera[], filter: string): Camera[] {
  const query = filter.trim().toLowerCase();
  if (!query) return cameras;
  if (query.includes(".") || query.includes("*")) return cameras.filter((camera) => camera.entityId === query);
  const words = normalize(query).split(" ").filter(Boolean);
  if (!words.length) return [];
  return cameras.filter(({ name, area, entityId }) => {
    const text = normalize(`${name} ${area ?? ""} ${entityId.slice("camera.".length)}`);
    return words.every((word) => text.includes(word));
  });
}
