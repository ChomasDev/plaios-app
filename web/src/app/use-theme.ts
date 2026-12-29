import { useEffect, useState } from "react";

const KEY = "agent-os-theme";

export function useTheme(forceDark = false) {
  const [dark, setDark] = useState(() => {
    try { return localStorage.getItem(KEY) === "dark"; }
    catch { return false; }
  });
  useEffect(() => {
    const root = document.documentElement;
    const active = forceDark || dark;
    root.classList.toggle("dark", active);
    // OpenUI follows the OS theme unless told otherwise; keep it in step with ours.
    root.dataset.openuiTheme = active ? "dark" : "light";
    // The voice stage has its own palette. Leave the owner's Main preference untouched.
    if (forceDark) return;
    try { localStorage.setItem(KEY, dark ? "dark" : "light"); }
    catch { /* Embedded browsers can disable storage. */ }
  }, [dark, forceDark]);
  return { dark, setDark };
}
