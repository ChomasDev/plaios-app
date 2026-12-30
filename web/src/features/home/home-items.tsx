import type { HomeEntry } from "@plaios/core/domain";
import { cn } from "@plaios/microfrontend";
import { ArrowUpRight, Check, X } from "lucide-react";
import type { ReactNode } from "react";

import { agentHref, mainHref } from "../../app/routes.js";
import { formatAgo, formatWhen } from "../../shared/format.js";
import { panelIcon } from "../../shared/kind-icons.js";
import { Avatar } from "../../shared/ui/avatar.js";
import type { AgentEntry } from "../agents/agents-model.js";
import type { App } from "../apps/apps-model.js";
import { useAppWindow } from "../apps/use-app-window.js";
import type { Home } from "./use-home.js";

interface ItemProps { item: HomeEntry; home: Home; app: App | undefined; onStart(prompt: string): void }

/** An agent's picture means "it is asking you"; a circle means the task is yours to tick. */
export function WaitingAgent({ entry }: { entry: AgentEntry }) {
  return <Item mark={<Avatar name={entry.title} face="wait" size={34} />}>
    <a href={agentHref(entry.id)} className="group block rounded-md">
      <Title>{entry.title}</Title>
      <span className="mt-px block text-sm text-warning">Aspetta una tua risposta</span>
    </a>
  </Item>;
}

export function TodoItem({ item, home, app, onStart, onOffer }: ItemProps & { onOffer(prompt: string): void }) {
  const isDone = home.isSettled(item);
  const canTick = item.settleable && !item.choices;
  const isLate = item.at !== undefined && Date.parse(item.at) < Date.now();
  const due = item.at ? `${isLate ? "Scaduto" : "Entro"} ${formatWhen(item.at)}` : undefined;

  const choose = async (id: string, prompt: string | undefined) => {
    if (await home.settle(item, id) && prompt) onOffer(prompt);
  };

  return <Item mark={canTick
    ? <button
      type="button"
      aria-label={`Fatto: ${item.title}`}
      aria-pressed={isDone}
      disabled={isDone}
      onClick={() => void home.settle(item)}
      className="mx-[5px] grid size-6 place-items-center rounded-full border-[1.5px] border-foreground/40 text-transparent transition-colors hover:border-primary hover:text-primary aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground"
    ><Check className="size-3.5" strokeWidth={3} /></button>
    : <AppMark app={app} />}
  >
    <Words item={item.code ? { ...item, detail: undefined } : item} app={app} done={isDone}>
      {due ? <span className={cn("mt-px block text-sm", isLate ? "text-warning" : "text-muted-foreground")}>{due}</span> : null}
    </Words>
    {/* The owner answers about these exact words: they are never cut. */}
    {item.code ? <pre tabIndex={0} className="mt-2 max-h-56 overflow-y-auto border-l-2 pl-3 font-mono text-[13px] leading-6 break-words whitespace-pre-wrap [scrollbar-width:thin]">{item.code}</pre> : null}
    {item.choices && item.settleable ? <div className="mt-2 flex flex-wrap gap-2">
      {item.choices.map(({ id, label, prompt }, index) => <button
        key={id}
        type="button"
        disabled={isDone}
        onClick={() => void choose(id, prompt)}
        className={cn(
          "h-[34px] rounded-[10px] border px-3.5 text-sm font-semibold transition-colors disabled:opacity-50",
          index ? "border-foreground/20 hover:bg-foreground/5" : "border-transparent bg-primary text-primary-foreground hover:bg-primary-hover",
        )}
      >{label}</button>)}
    </div> : null}
    {item.code && item.detail ? <p className="mt-2 text-sm break-words text-muted-foreground">{item.detail}</p> : null}
    {item.prompt && !isDone ? <HandOver onClick={() => onStart(item.prompt!)} /> : null}
    {home.hasFailed(item) ? <Failed /> : null}
  </Item>;
}

export function NewsItem({ item, home, app, onStart }: ItemProps) {
  const source = [app?.title, item.at ? formatAgo(item.at) : undefined].filter(Boolean).join(", ");

  return <Item
    mark={<AppMark app={app} />}
    aside={item.settleable ? <button
      type="button"
      title="Segna come letto"
      aria-label={`Segna come letto: ${item.title}`}
      onClick={() => void home.settle(item)}
      className="grid size-[30px] place-items-center rounded-[9px] text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground"
    ><X className="size-[15px]" /></button> : null}
  >
    <Words item={item} app={app}>
      {source ? <span className="mt-px block text-sm text-muted-foreground">{source}</span> : null}
    </Words>
    {item.prompt ? <HandOver onClick={() => onStart(item.prompt!)} /> : null}
    {home.hasFailed(item) ? <Failed /> : null}
  </Item>;
}

function Item({ mark, aside, children }: { mark: ReactNode; aside?: ReactNode; children: ReactNode }) {
  return <li className="grid grid-cols-[34px_minmax(0,1fr)_auto] items-start gap-x-[13px] py-2.5">
    {mark}
    <div>{children}</div>
    {aside}
  </li>;
}

function AppMark({ app }: { app: App | undefined }) {
  if (!app) return <span />;

  const Icon = panelIcon(app.component.kind, app.icon);

  return <Icon aria-hidden="true" className="mx-[7px] mt-0.5 size-5 text-muted-foreground" />;
}

/** What the item says. It opens where it comes from: its own address, or the app that wrote it. */
function Words({ item, app, done, children }: { item: HomeEntry; app: App | undefined; done?: boolean; children?: ReactNode }) {
  const openWindow = useAppWindow();
  const text = <>
    <Title done={done}>{item.title}{item.url ? <ArrowUpRight aria-hidden="true" className="ml-1 inline size-3.5 align-baseline text-muted-foreground" /> : null}</Title>
    {item.detail ? <span className="mt-px line-clamp-2 block text-sm break-words text-muted-foreground">{item.detail}</span> : null}
    {children}
  </>;
  if (item.url) return <a href={item.url} target="_blank" rel="noopener noreferrer" className="group block rounded-md">{text}</a>;
  if (!app) return text;

  return <a
    href={mainHref(item.instanceId)}
    className="group block rounded-md"
    onClick={(event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey) return;

      event.preventDefault();
      openWindow(app);
    }}
  >{text}</a>;
}

function Title({ done, children }: { done?: boolean; children: ReactNode }) {
  return <strong className={cn(
    "block pt-px text-[15.5px] leading-[1.35] font-semibold break-words text-pretty decoration-foreground/35 underline-offset-[3px] group-hover:underline",
    done && "font-medium text-muted-foreground line-through",
  )}>{children}</strong>;
}

function HandOver({ onClick }: { onClick(): void }) {
  return <button type="button" onClick={onClick} className="mt-1.5 rounded-md py-1 text-sm font-[550] text-primary hover:underline hover:underline-offset-[3px]">Affida a un agente</button>;
}

function Failed() {
  return <p role="alert" className="mt-1.5 text-sm text-destructive">Non sono riuscito a salvarlo. Riprova.</p>;
}
