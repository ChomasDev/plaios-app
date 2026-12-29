import { cn } from "@plaios/microfrontend";
import { Check } from "lucide-react";
import type { ReactNode } from "react";

import { agentHref } from "../../app/routes.js";
import { formatTime } from "../../shared/format.js";
import type { AgentDoing, AgentGroupDto } from "../../shared/types.js";
import { Avatar } from "../../shared/ui/avatar.js";
import { childState, faceOf, type AgentEntry, type AgentState } from "./agents-model.js";
import { channelName } from "./channels.js";
import { Elapsed } from "./elapsed.js";
import { briefOf, toolName } from "./step-labels.js";

type Child = AgentGroupDto["agents"][number];

/** An agent of the home with the sub-agents it started, tied to it by a line. */
export function AgentTeam({ entry, openId, openAgentId }: { entry: AgentEntry; openId?: string; openAgentId?: string }) {
  const isOpen = entry.id === openId;
  const children = entry.run?.agents ?? [];

  return <li className="border-t py-2 first:border-t-0 first:pt-0">
    <AgentRow entry={entry} current={isOpen && !openAgentId} />
    {children.length ? <ul className="agent-children" aria-label={`Subagenti di ${entry.title}`}>
      {children.map((child) => <li key={child.id}>
        <ChildRow child={child} entry={entry} current={isOpen && openAgentId === child.id} />
      </li>)}
    </ul> : null}
  </li>;
}

export function AgentRow({ entry, current, quiet }: { entry: AgentEntry; current: boolean; quiet?: boolean }) {
  const { id, title, state, run, startedAt, endedAt } = entry;
  const plan = state === "work" ? run?.plan : undefined;

  return <Row
    href={agentHref(id)}
    current={current}
    size={quiet ? 32 : 48}
    face={<Avatar name={title} face={faceOf(state)} size={quiet ? 32 : 48} />}
    title={title}
    line={statusLine(entry)}
    state={state}
    aside={<>
      {quiet && endedAt ? formatTime(endedAt) : <span className="text-foreground"><Elapsed from={startedAt} to={endedAt} /></span>}
      {quiet ? null : <small className="block text-sm max-sm:hidden">{plan ? `${plan.done} di ${plan.total}` : run ? channelName(run.channel) : "Qui"}</small>}
    </>}
  />;
}

function ChildRow({ child, entry, current }: { child: Child; entry: AgentEntry; current: boolean }) {
  const state = childState(child.status);

  return <Row
    href={agentHref(entry.id, child.id)}
    current={current}
    size={30}
    face={<Avatar name={child.title} face={faceOf(state)} size={30} />}
    title={child.title}
    line={childLine(child)}
    state={state}
    aside={<span className="flex items-center gap-1.5 text-foreground">
      {child.status === "done" ? <Check aria-label="Finito" className="size-[15px] text-primary" /> : null}
      <Elapsed from={child.startedAt} to={child.endedAt} />
    </span>}
  />;
}

function Row({ href, current, size, face, title, line, state, aside }: {
  href: string; current: boolean; size: number; face: ReactNode; title: string; line: string; state: AgentState; aside: ReactNode;
}) {
  const isBig = size > 40;

  return <a
    href={href}
    aria-current={current ? "true" : undefined}
    className={cn(
      "-mx-2.5 flex items-center rounded-[14px] px-2.5 transition-colors hover:bg-foreground/5 aria-[current]:bg-foreground/[.09]",
      isBig ? "gap-[15px] py-[11px]" : "gap-3 py-[7px]",
    )}
  >
    {face}
    <span className="min-w-0 flex-1">
      <strong className={cn("block truncate", isBig ? "text-[17px] leading-[1.3] font-semibold tracking-[-0.012em]" : "text-[15px] font-[550]")}>{title}</strong>
      <span className={cn("block truncate", isBig ? "mt-0.5" : "text-sm", state === "wait" ? "text-warning" : state === "fail" ? "text-destructive" : "text-muted-foreground")}>{line}</span>
    </span>
    <span className="shrink-0 text-right text-sm text-muted-foreground">{aside}</span>
  </a>;
}

/** What an agent is doing right now, in one line. */
export function statusLine({ state, run }: AgentEntry): string {
  if (state === "wait") return "Aspetta una tua risposta";
  if (state === "unread") return "Ha risposto";
  if (state === "fail") return "Non è riuscito";
  if (state === "done") return run?.status === "stopped" ? "Fermato da te" : "Finito";

  const busy = run?.agents.filter(({ status }) => status === "running").length ?? 0;
  if (busy) return busy === 1 ? "Aspetta un subagente" : `Aspetta ${busy} subagenti`;

  return doingLine(run?.doing) ?? "Legge la richiesta";
}

function childLine({ status, doing }: Child): string {
  if (status === "stopped") return "Fermato da te";
  if (status === "failed") return "Non è riuscito";
  if (status === "done") return "Ha consegnato il resoconto";

  return doingLine(doing) ?? "Legge il compito";
}

function doingLine(doing: AgentDoing | undefined): string | undefined {
  if (!doing) return;
  if (doing.kind === "thought") return "Ragiona";

  const about = doing.status === "failed" ? "non riuscita, riprova" : briefOf(doing.detail);

  return about ? `${toolName(doing.label)}: ${about}` : toolName(doing.label);
}
