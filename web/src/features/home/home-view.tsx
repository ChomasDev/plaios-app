import { cn } from "@plaios/microfrontend";
import type { HomeEntry } from "@plaios/core/domain";
import { SlidersHorizontal } from "lucide-react";
import { useState, type ReactNode } from "react";

import { mainHref } from "../../app/routes.js";
import { formatWhen } from "../../shared/format.js";
import { Avatar } from "../../shared/ui/avatar.js";
import { AgentRow, AgentTeam } from "../agents/agent-row.js";
import { headline, type AgentLists } from "../agents/agents-model.js";
import { useAppWindow } from "../apps/use-app-window.js";
import type { Apps } from "../apps/use-apps.js";
import { NewsItem, TodoItem, WaitingAgent } from "./home-items.js";
import { Overview } from "./overview.js";
import type { Home } from "./use-home.js";

const SHOWN = 5;

interface HomeProps {
  agents: AgentLists & { ready: boolean };
  home: Home;
  apps: Apps;
  openId?: string;
  openAgentId?: string;
  /** Hands an item to a new agent. */
  onStart(prompt: string): void;
  /** Puts words in the composer, for the owner to change or send. */
  onOffer(prompt: string): void;
}

/** Who is working, what is left to the owner and what is new. Next to an open agent it becomes one narrow column. */
export function HomeView({ agents, home, apps, openId, openAgentId, onStart, onOffer }: HomeProps) {
  const isSide = openId !== undefined;
  const waiting = agents.active.filter(({ state }) => state === "wait");
  const others = agents.active.filter(({ state }) => state !== "wait");
  const working = others.filter(({ state }) => state === "work").length;
  const isReady = agents.ready && home.ready;
  const todoCount = waiting.length + home.todo.filter((item) => !home.isSettled(item)).length;

  return <div className={cn("px-3 pt-3.5 pb-40 sm:px-6", isSide && "lg:pr-7")}>
    <div className={cn("mx-auto max-w-[720px]", !isSide && "lg:max-w-[1120px]")}>
      <h1 className={cn("min-h-[1.15em] text-[26px] leading-[1.15] font-[650] tracking-[-0.028em] text-balance", isSide ? "lg:text-2xl" : "sm:text-[31px]")}>
        {isReady ? headline(working, todoCount) : null}
      </h1>

      <div className={cn("flex flex-col", !isSide && "lg:grid lg:grid-cols-[minmax(0,1fr)_390px] lg:items-start lg:gap-x-16")}>
        <div className={cn("contents", !isSide && "lg:block")}>
          <Section title="Agenti">
            {others.length ? <ul>{others.map((entry) => <AgentTeam key={entry.id} entry={entry} openId={openId} openAgentId={openAgentId} />)}</ul>
              : agents.ready ? <Nothing>Scrivi un compito qui sotto: l’agente che lo prende compare qui.</Nothing> : null}
          </Section>
          <div className="order-1 mt-5 flex flex-wrap gap-x-5 gap-y-1">
            {agents.finished.length ? <Fold label={`Finiti, ${agents.finished.length}`} names={agents.finished.map(({ title }) => title)}>
              {agents.finished.map((entry) => <li key={entry.id}><AgentRow entry={entry} current={entry.id === openId && !openAgentId} quiet /></li>)}
            </Fold> : null}
            {home.scheduled.length ? <Fold label={`In programma, ${home.scheduled.length}`} names={home.scheduled.map(({ title }) => title)}>
              {home.scheduled.map((item) => <ScheduledRow key={home.keyOf(item)} item={item} apps={apps} />)}
            </Fold> : null}
          </div>
          {isSide ? null : <Overview apps={apps} />}
        </div>

        <div className={cn("contents", !isSide && "lg:block")}>
          <Section title="Da fare">
            <Shorten items={[
              ...waiting.map((entry) => <WaitingAgent key={entry.id} entry={entry} />),
              ...home.todo.map((item) => <TodoItem key={home.keyOf(item)} item={item} home={home} app={apps.find(item.instanceId)} onStart={onStart} onOffer={onOffer} />),
            ]} />
            {home.isError ? <p role="alert" className="py-2 text-sm text-destructive">Non riesco a leggere le cose da fare. Riprovo tra poco.</p>
              : isReady && !waiting.length && !home.todo.length ? <Nothing>Niente da fare per te.</Nothing> : null}
          </Section>
          <Section title="Novità">
            <Shorten items={home.news.map((item) => <NewsItem key={home.keyOf(item)} item={item} home={home} app={apps.find(item.instanceId)} onStart={onStart} />)} />
            {home.ready && !home.isError && !home.news.length ? <Nothing>Hai letto tutto.</Nothing> : null}
          </Section>
        </div>
      </div>
    </div>
  </div>;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section>
    <h2 className="mt-7 mb-1.5 text-[15px] font-[650]">{title}</h2>
    {children}
  </section>;
}

function Nothing({ children }: { children: ReactNode }) {
  return <p className="max-w-[46ch] py-2 text-pretty text-muted-foreground">{children}</p>;
}

/** The first few items; the rest on request. */
function Shorten({ items }: { items: ReactNode[] }) {
  const [all, setAll] = useState(false);
  const hidden = items.length - SHOWN;
  if (!items.length) return null;

  return <>
    <ul className="divide-y">{all ? items : items.slice(0, SHOWN)}</ul>
    {hidden > 0 ? <button type="button" onClick={() => setAll(!all)} className="mt-1.5 rounded-md py-1 text-sm font-[550] text-primary hover:underline hover:underline-offset-[3px]">
      {all ? "Mostra meno" : hidden === 1 ? "Un’altra" : `Altre ${hidden}`}
    </button> : null}
  </>;
}

function Fold({ label, names, children }: { label: string; names: readonly string[]; children: ReactNode }) {
  return <details className="min-w-0 max-w-full open:basis-full">
    <summary className="-ml-2 flex w-fit list-none items-center gap-2.5 rounded-[10px] px-2 py-1.5 text-[14.5px] text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground [&::-webkit-details-marker]:hidden">
      <span className="flex -space-x-1.5 *:rounded-full *:ring-2 *:ring-background">
        {names.slice(0, 4).map((name, index) => <Avatar key={index} name={name} size={22} />)}
      </span>
      {label}
    </summary>
    <ul className="pt-1">{children}</ul>
  </details>;
}

/** It opens where its name, time and request can be changed. */
function ScheduledRow({ item, apps }: { item: HomeEntry; apps: Apps }) {
  const openWindow = useAppWindow();
  const app = apps.find(item.instanceId);
  const content = <>
    <Avatar name={item.title} size={32} />
    <span className="min-w-0 flex-1 truncate text-[15px] font-[550] decoration-foreground/35 underline-offset-[3px] group-hover:underline">{item.title}</span>
    {item.at ? <time dateTime={item.at} className="shrink-0 text-sm text-muted-foreground">{formatWhen(item.at)}</time> : null}
  </>;
  if (!app) return <li className="flex items-center gap-3 py-[7px]">{content}</li>;

  return <li>
    <a
      href={mainHref(item.instanceId, item.page)}
      title={`Modifica ${item.title}`}
      className="group flex items-center gap-3 rounded-md py-[7px]"
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;

        event.preventDefault();
        openWindow(app, { page: item.page });
      }}
    >
      {content}
      <SlidersHorizontal aria-hidden="true" className="size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground" />
    </a>
  </li>;
}
