import { useMemo, useState } from "react";

import type { ChatStep } from "../../shared/types.js";
import { logLines } from "./agent-log.js";

const clock = new Intl.DateTimeFormat("it-IT", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

export function AgentLog({ steps, agentId }: { steps: readonly ChatStep[]; agentId?: string }) {
  const [errorsOnly, setErrorsOnly] = useState(false);
  const lines = useMemo(() => logLines(steps, agentId), [steps, agentId]);
  const errors = lines.filter(({ level }) => level === "error");
  const shown = errorsOnly ? errors : lines;

  return <>
    {errors.length ? <label className="mb-3 flex w-fit cursor-pointer items-center gap-2 text-sm text-muted-foreground">
      <input type="checkbox" checked={errorsOnly} onChange={(event) => setErrorsOnly(event.target.checked)} className="size-[15px] accent-primary" />
      Solo errori, {errors.length}
    </label> : null}
    {shown.length ? <ol className="font-mono text-[12.5px] leading-[1.75]">
      {shown.map(({ at, level, source, text }, index) => <li key={index} data-level={level} className="grid grid-cols-[66px_minmax(0,1fr)] gap-x-3 data-[level=error]:text-destructive sm:grid-cols-[74px_150px_minmax(0,1fr)]">
        <time dateTime={at} className="opacity-70">{clock.format(new Date(at))}</time>
        <span title={source} className="truncate opacity-70 max-sm:hidden">{source}</span>
        <span className="break-words">{text}</span>
      </li>)}
    </ol> : <p className="text-muted-foreground">Ancora nessuna riga.</p>}
  </>;
}
