import { useEffect, useState } from "react";

interface Sheet {
  users: number;
  element: HTMLLinkElement;
  ready: boolean;
}

const sheets = new Map<string, Sheet>();

/** Share a stylesheet while its panels are mounted, then remove its global rules. */
export function useComponentStyles(styleUrl?: string): boolean {
  const [loaded, setLoaded] = useState<Sheet>();

  useEffect(() => {
    if (!styleUrl) return;

    const sheet = acquire(styleUrl);
    const done = () => {
      sheet.ready = true;
      setLoaded(sheet);
    };

    if (sheet.ready) done();
    else {
      sheet.element.addEventListener("load", done, { once: true });
      sheet.element.addEventListener("error", done, { once: true });
    }

    return () => {
      sheet.element.removeEventListener("load", done);
      sheet.element.removeEventListener("error", done);
      if (--sheet.users) return;

      sheets.delete(styleUrl);
      sheet.element.remove();
    };
  }, [styleUrl]);

  return !styleUrl || (loaded !== undefined && loaded === sheets.get(styleUrl));
}

function acquire(url: string): Sheet {
  const existing = sheets.get(url);
  if (existing) {
    existing.users++;
    return existing;
  }

  const element = document.createElement("link");
  element.rel = "stylesheet";
  element.href = url;
  const sheet = { element, users: 1, ready: false };
  sheets.set(url, sheet);
  document.head.append(element);

  return sheet;
}
