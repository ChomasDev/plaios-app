import { useEffect, useState } from "react";

export type View = "main" | "agent" | "chat" | "voce" | "plugin" | "cameras" | "canvas" | "history" | "components" | "store" | "settings";
export interface Route { view: View; selectedId?: string; agentId?: string; query?: string; packageName?: string }

const VIEWS: readonly View[] = ["main", "voce", "canvas", "history", "chat", "components", "store", "settings"];

export function parseHash(hash = location.hash): Route {
  const [head = "", ...rest] = hash.replace(/^#/, "").split("/");
  let value: string;
  try {
    value = decodeURIComponent(rest.join("/"));
  } catch {
    return { view: "main" };
  }

  switch (rest.length ? head : "") {
    case "agent": {
      const [selectedId, agentId] = rest.map(decodeURIComponent);
      return { view: "agent", selectedId, agentId };
    }
    case "main": return { view: "main", selectedId: value.split("?")[0] };
    case "cameras": {
      const [selectedId, query] = rest.map(decodeURIComponent);
      return { view: "cameras", selectedId, query };
    }
    case "plugin": return { view: "plugin", selectedId: value.split("?")[0] };
    case "component": return { view: "components", selectedId: value.split("?")[0] };
    case "package": return { view: "store", packageName: value };
    case "store": return { view: "store", query: value };
  }

  return { view: VIEWS.includes(head as View) ? head as View : "main" };
}

export function navigate(view: View): void {
  location.hash = view;
}

export const homeHref = "#main";

/** One agent at work; `agentId` is one of the sub-agents it started. */
export function agentHref(id: string, agentId?: string): string {
  return ["#agent", id, ...(agentId ? [agentId] : [])].map((part, index) => index ? encodeURIComponent(part) : part).join("/");
}

export function componentHref(instanceId: string): string {
  return `#component/${encodeURIComponent(instanceId)}`;
}

export function openComponent(instanceId: string): void {
  location.hash = componentHref(instanceId);
}

/** `page` is a query the app's own page reads from the address, to show one thing. */
export function mainHref(instanceId: string, page?: string): string {
  return `#main/${encodeURIComponent(instanceId)}${page ? `?${page}` : ""}`;
}

export function standaloneHref(instanceId: string, page?: string): string {
  return `#plugin/${encodeURIComponent(instanceId)}${page ? `?${page}` : ""}`;
}

/** The cameras of one integration; `about` is a camera or a place. */
export function camerasHref(instanceId: string, about = ""): string {
  return `#cameras/${encodeURIComponent(instanceId)}/${encodeURIComponent(about)}`;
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
