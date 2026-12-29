import { useEffect, useState } from "react";

const KEY = "agent-os-theme";

export interface Theme { dark: boolean; setDark(dark: boolean): void }

/** The owner's choice, shared by every page and window that is open. */
export function useTheme(): Theme {
  const [dark, setDark] = useState(read);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("dark", dark);
    // OpenUI follows the OS theme unless told otherwise; keep it in step with ours.
    root.dataset.openuiTheme = dark ? "dark" : "light";
    try {
      localStorage.setItem(KEY, dark ? "dark" : "light");
    } catch {
      // Embedded browsers can disable storage.
    }
  }, [dark]);

  useEffect(() => {
    const onStorage = ({ key }: StorageEvent) => {
      if (key === KEY) setDark(read());
    };
    window.addEventListener("storage", onStorage);

    return () => window.removeEventListener("storage", onStorage);
  }, []);

  return { dark, setDark };
}

function read(): boolean {
  try {
    return localStorage.getItem(KEY) === "dark";
  } catch {
    return false;
  }
}
