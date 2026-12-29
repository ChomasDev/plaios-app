import { Button, Notice, Segmented, cn } from "@plaios/microfrontend";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { requestJson } from "../../shared/api.js";
import type { HostLogEntry } from "../../shared/types.js";
import { SearchField } from "../../shared/ui/search-field.js";

type Level = "all" | "warn" | "error";

const TIME = new Intl.DateTimeFormat("it-IT", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const COLORS: Partial<Record<HostLogEntry["level"], string>> = { debug: "text-muted-foreground", warn: "text-warning", error: "text-destructive" };

/** The host's last console lines, refreshed while they are on screen. */
export function LogView() {
  const [level, setLevel] = useState<Level>("all");
  const [query, setQuery] = useState("");
  const [isFollowing, setFollowing] = useState(true);
  const [isCopied, setCopied] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // shortcut: refetches the whole 1000-line buffer every 3s; switch to a cursor if this crosses a slow link often.
  const logs = useQuery({ queryKey: ["logs"], queryFn: () => requestJson<HostLogEntry[]>("/api/logs"), refetchInterval: isFollowing ? 3_000 : false });

  const entries = logs.data ?? [];
  const needle = query.trim().toLowerCase();
  const visible = entries.filter((entry) => isAtLeast(entry, level) && entry.text.toLowerCase().includes(needle));
  const count = (wanted: Level) => entries.filter((entry) => isAtLeast(entry, wanted)).length;
  const last = visible.at(-1)?.seq;

  // Scrolls only the lines, never the page.
  useEffect(() => {
    if (isFollowing && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [isFollowing, last]);

  const onCopy = async () => {
    await navigator.clipboard.writeText(visible.map(({ at, level: name, text }) => `${at} ${name.toUpperCase()} ${text}`).join("\n"));
    setCopied(true);
  };

  return <>
    <div className="flex flex-wrap items-center gap-2">
      <SearchField label="Cerca nel log" value={query} onChange={(value) => { setQuery(value); setCopied(false); }} />
      <Segmented
        label="Livello"
        value={level}
        onChange={(value) => { setLevel(value); setCopied(false); }}
        options={[
          { value: "all", label: "Tutto" },
          { value: "warn", label: `Avvisi, ${count("warn")}` },
          { value: "error", label: `Errori, ${count("error")}` },
        ]}
      />
    </div>
    <div className="mt-1 -ml-3.5 flex gap-1">
      <Button variant="ghost" onClick={() => setFollowing(!isFollowing)}>{isFollowing ? "Metti in pausa" : "Riprendi"}</Button>
      <Button variant="ghost" onClick={() => void onCopy()}>{isCopied ? "Copiato" : "Copia"}</Button>
    </div>
    {logs.isError ? <Notice tone="error">Non riesco a leggere il log. {logs.error.message}</Notice> : null}
    {logs.data && !visible.length ? <p className="py-3 text-muted-foreground">Nessuna riga.</p> : null}
    <div ref={box} role="log" aria-live="off" tabIndex={0} className="mt-2 max-h-[calc(100svh-330px)] min-h-60 overflow-y-auto border-t pt-2 font-mono text-[12.5px] leading-[1.7] [scrollbar-width:thin]">
      {visible.map((entry) => <p key={entry.seq} className={cn("grid grid-cols-[auto_minmax(0,1fr)] gap-x-4", COLORS[entry.level])}>
        <time dateTime={entry.at} className="text-muted-foreground tabular-nums">{TIME.format(new Date(entry.at))}</time>
        <span className="[overflow-wrap:anywhere] whitespace-pre-wrap">{entry.text}</span>
      </p>)}
    </div>
  </>;
}

/** Warnings include the errors: who looks for problems wants both. */
function isAtLeast({ level }: HostLogEntry, wanted: Level): boolean {
  return wanted === "all" || level === "error" || level === wanted;
}
