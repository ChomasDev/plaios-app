import { useEffect, useState } from "react";

export type View = "main" | "voce" | "plugin" | "canvas" | "history" | "chat" | "components" | "store" | "settings";
export type Pane = "history" | "chat" | "manage";
export interface Route { view: View; selectedId?: string; query?: string; packageName?: string }

const VIEWS: readonly View[] = ["main", "voce", "canvas", "history", "chat", "components", "store", "settings"];

export function parseHash(hash = location.hash): Route {
  let value: string;
  try {
    value = decodeURIComponent(hash.replace(/^#/, ""));
  } catch {
    return { view: "main" };
  }

  if (value.startsWith("plugin/")) return { view: "plugin", selectedId: value.slice(7) };
  if (value.startsWith("main/")) return { view: "main", selectedId: value.slice(5) };
  if (value.startsWith("component/")) return { view: "components", selectedId: value.slice("component/".length).split("?")[0] };
  if (value.startsWith("package/")) return { view: "store", packageName: value.slice("package/".length) };
  if (value.startsWith("store/")) return { view: "store", query: value.slice("store/".length) };
  if (VIEWS.includes(value as View)) return { view: value as View };
  return { view: "main" };
}

export function paneOf(view: View): Pane {
  if (view === "canvas" || view === "main" || view === "voce" || view === "plugin") return "chat";
  if (view === "history" || view === "chat") return view;
  return "manage";
}

export function navigate(view: View): void {
  location.hash = view;
}

export function openComponent(instanceId: string): void {
  location.hash = `component/${encodeURIComponent(instanceId)}`;
}

export function mainHref(instanceId: string): string {
  return "#main/" + encodeURIComponent(instanceId);
}

export function standaloneHref(instanceId: string): string {
  return "#plugin/" + encodeURIComponent(instanceId);
}

export function packageHref(name: string): string {
  return `#package/${encodeURIComponent(name)}`;
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseHash());
  useEffect(() => {
    const onHashChange = () => setRoute(parseHash());
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);
  return route;
}
