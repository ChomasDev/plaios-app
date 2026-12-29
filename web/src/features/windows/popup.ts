import type { Place } from "./geometry.js";

/** A real browser window, where the page's own window was. Undefined when the browser blocks it. */
export function openPopup(url: string, name: string, place: Place): Window | undefined {
  const left = Math.round(window.screenX + place.x);
  const top = Math.round(window.screenY + (window.outerHeight - window.innerHeight) + place.y);
  const features = `popup,width=${Math.round(place.width)},height=${Math.round(place.height)},left=${left},top=${top}`;

  return window.open(url, name.replace(/\W/g, "-"), features) ?? undefined;
}

/** Gives an empty popup the look of this page and keeps both in step: theme, and styles that load later. */
export function dress(popup: Window, title: string): () => void {
  const { document: target } = popup;
  target.title = title;
  target.documentElement.lang = document.documentElement.lang;
  const base = target.createElement("base");
  base.href = location.origin;
  target.head.replaceChildren(base);

  const styles = () => {
    const copies = [...document.head.querySelectorAll("style, link[rel=stylesheet]")].map((node) => target.importNode(node, true));
    target.head.replaceChildren(base, ...copies);
  };
  const theme = () => {
    target.documentElement.className = document.documentElement.className;
  };
  styles();
  theme();

  const styleObserver = new MutationObserver(styles);
  styleObserver.observe(document.head, { childList: true, characterData: true, subtree: true });
  const themeObserver = new MutationObserver(theme);
  themeObserver.observe(document.documentElement, { attributeFilter: ["class"] });

  return () => {
    styleObserver.disconnect();
    themeObserver.disconnect();
  };
}
