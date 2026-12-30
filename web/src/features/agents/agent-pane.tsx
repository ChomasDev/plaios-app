import { TextContentWrapper } from "@openuidev/react-ui";
import { cn } from "@plaios/microfrontend";
import { ChevronLeft, Maximize2, PictureInPicture2, X } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";

import { agentHref, homeHref } from "../../app/routes.js";
import { formatWhen } from "../../shared/format.js";
import type { AgentDetailDto, ChatStep, RuntimeComponentDto } from "../../shared/types.js";
import { Avatar } from "../../shared/ui/avatar.js";
import { useNow } from "../../shared/use-now.js";
import { ThinkingDots } from "../chat/thinking-dots.js";
import { TurnView } from "../chat/turn-view.js";
import type { useApps } from "../apps/use-apps.js";
import { PendingApprovals } from "../home/pending-approvals.js";
import type { Home } from "../home/use-home.js";
import { useStickToBottom } from "../chat/use-stick-to-bottom.js";
import { Timeline } from "../chat/work-log.js";
import type { Conversation, Turn } from "../conversations/use-conversations.js";
import { useWindows } from "../windows/windows.js";
import { chatWindow } from "../chat/chat-window.js";
import { AgentLog } from "./agent-log-view.js";
import { childState, faceOf, type AgentEntry, type AgentState } from "./agents-model.js";
import { channelName } from "./channels.js";
import { Elapsed } from "./elapsed.js";
import { useAgentDetail, useStopAgent } from "./use-agents.js";

type View = "steps" | "log";

interface PaneProps {
  id: string;
  agentId?: string;
  /** Absent for an old conversation, and for work the host no longer remembers. */
  entry?: AgentEntry;
  conversation?: Conversation;
  components: RuntimeComponentDto[];
  home: Home;
  apps: ReturnType<typeof useApps>;
  onAsk(text: string): void;
}

/** One agent opened next to the list: who it is, what it is doing step by step, and the same work as a log. */
export function AgentPane({ id, agentId, entry, conversation, components, home, apps, onAsk }: PaneProps) {
  const [view, setView] = useState<View>("steps");
  useEffect(() => setView("steps"), [id]);
  const run = entry?.run;
  const isLive = run?.status === "running";
  // A web conversation is already here, streaming. Everything else is read from the host.
  const needsDetail = !conversation || agentId !== undefined || view === "log";
  const { data: detail, isError } = useAgentDetail(needsDetail ? run?.id : undefined, isLive);
  const child = run?.agents.find((item) => item.id === agentId);
  const scroll = useStickToBottom(`${id}/${agentId ?? ""}/${view}`, view === "steps" && !entry?.endedAt);

  const title = child?.title ?? conversation?.title ?? entry?.title;
  if (!title) return <Gone />;

  const state = child ? childState(child.status) : entry?.state ?? "done";
  const steps = detail?.steps ?? conversation?.turns.flatMap((turn) => turn.steps ?? []) ?? [];

  return <section aria-label={title} className="flex h-full min-w-0 flex-col">
    <div className="shrink-0 px-3 pt-3.5 sm:px-6 lg:pr-6 lg:pl-10">
      <div className="max-w-[800px]">
        <PaneBar conversation={conversation} title={title} />
        <div className="mt-2 flex items-center gap-4">
          <Avatar name={title} face={faceOf(state)} size={60} />
          <div className="min-w-0 flex-1">
            <h1 className="line-clamp-2 text-xl leading-tight font-[650] tracking-[-0.022em] break-words sm:text-2xl">{title}</h1>
            <p className="mt-1 truncate text-muted-foreground"><Status entry={entry} child={child} state={state} conversation={conversation} /></p>
          </div>
          {run && (child ?? run).status === "running" ? <StopButton id={run.id} agentId={agentId} /> : null}
        </div>
        {run?.agents.length ? <Crew entry={entry!} agentId={agentId} /> : null}
        <div role="tablist" className="mt-4 flex gap-5 border-b">
          <Tab view="steps" current={view} onPick={setView}>Attività</Tab>
          <Tab view="log" current={view} onPick={setView}>Log</Tab>
        </div>
      </div>
    </div>

    <div ref={scroll.scrollRef} onScroll={scroll.onScroll} role="tabpanel" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 sm:px-6 lg:pr-6 lg:pl-10">
      <div ref={scroll.contentRef} className="max-w-[800px] pt-5 pb-40">
        {isError ? <p role="alert" className="text-muted-foreground">PLAIOS si è riavviato e non ricorda più questi passaggi.</p>
          : view === "log" ? <AgentLog steps={steps} agentId={agentId} />
          : agentId ? <ChildActivity steps={steps} agentId={agentId} live={child?.status === "running"} />
          : conversation ? <Turns turns={conversation.turns} title={title} loaded={conversation.loaded} components={components} onAsk={onAsk} />
          : detail ? <RunActivity detail={detail} title={title} components={components} onAsk={onAsk} /> : <ThinkingDots />}
        {view === "steps" && !agentId ? <PendingApprovals steps={steps} home={home} apps={apps} /> : null}
      </div>
    </div>
  </section>;
}

function PaneBar({ conversation, title }: { conversation?: Conversation; title: string }) {
  const { open } = useWindows();

  return <div className="flex items-center text-sm font-medium text-muted-foreground">
    <a href={homeHref} className="mr-auto -ml-2 flex h-[34px] items-center gap-1.5 rounded-[9px] pr-2.5 pl-1.5 transition-colors hover:bg-foreground/5 hover:text-foreground">
      <X className="size-[17px] max-lg:hidden" /><ChevronLeft className="size-[17px] lg:hidden" />
      <span className="max-lg:hidden">Chiudi</span><span className="lg:hidden">Agenti</span>
    </a>
    {conversation ? <>
      <button
        type="button"
        title="Apri in una finestra"
        aria-label="Apri in una finestra"
        onClick={() => { open(chatWindow(conversation.id, title)); location.hash = homeHref; }}
        className="grid size-9 place-items-center rounded-xl transition-colors hover:bg-foreground/5 hover:text-foreground max-sm:hidden"
      ><PictureInPicture2 className="size-[17px]" /></button>
      <a href="#chat" title="A tutta pagina" aria-label="A tutta pagina" className="grid size-9 place-items-center rounded-xl transition-colors hover:bg-foreground/5 hover:text-foreground max-sm:hidden"><Maximize2 className="size-[17px]" /></a>
    </> : null}
  </div>;
}

type Child = NonNullable<AgentEntry["run"]>["agents"][number];

const VERBS: Record<AgentState, string> = { work: "Al lavoro da", wait: "Aspetta una tua risposta", unread: "Finito in", done: "Finito in", fail: "Non è riuscito dopo" };

function Status({ entry, child, state, conversation }: { entry?: AgentEntry; child?: Child; state: AgentState; conversation?: Conversation }): ReactNode {
  if (!entry) return conversation ? `Ultimo messaggio ${formatWhen(conversation.updatedAt)}` : null;

  const stopped = (child ?? entry.run)?.status === "stopped";
  const time = state === "wait" ? null : <Elapsed from={(child ?? entry).startedAt} to={(child ?? entry).endedAt} />;
  const origin = child ? <>, subagente di <a href={agentHref(entry.id)} className="underline underline-offset-[3px]">{entry.title}</a></>
    : entry.run && entry.run.channel !== "web" ? `, ${entry.run.guest ? "chiesto da un ospite su" : "da"} ${channelName(entry.run.channel)}` : null;

  return <>{stopped ? "Fermato da te dopo" : VERBS[state]} {time}{origin}</>;
}

function StopButton({ id, agentId }: { id: string; agentId?: string }) {
  const stop = useStopAgent();
  const [state, setState] = useState<"idle" | "stopping" | "failed">("idle");
  useEffect(() => setState("idle"), [id, agentId]);

  return <button
    type="button"
    disabled={state === "stopping"}
    onClick={() => {
      setState("stopping");
      stop(id, agentId).catch(() => setState("failed"));
    }}
    className="h-9 shrink-0 rounded-[10px] border border-foreground/20 px-3.5 text-sm font-semibold transition-colors hover:bg-foreground/5 disabled:opacity-50"
  >{state === "stopping" ? "Si ferma…" : state === "failed" ? "Riprova a fermarlo" : "Ferma"}</button>;
}

/** The whole group, to move from one to the other without going back to the list. */
function Crew({ entry, agentId }: { entry: AgentEntry; agentId?: string }) {
  const members = [
    { id: undefined, name: "Principale", seed: entry.title, state: entry.state },
    ...entry.run!.agents.map((item) => ({ id: item.id, name: item.title, seed: item.title, state: childState(item.status) })),
  ];

  return <nav aria-label="Gruppo" className="-mx-2 mt-4 flex gap-1 overflow-x-auto [scrollbar-width:none]">
    {members.map((member) => <a
      key={member.id ?? "lead"}
      href={agentHref(entry.id, member.id)}
      aria-current={member.id === agentId ? "true" : undefined}
      className="flex shrink-0 items-center gap-2 rounded-full py-1.5 pr-3.5 pl-[7px] text-sm text-muted-foreground transition-colors hover:bg-foreground/5 aria-[current]:bg-foreground/[.09] aria-[current]:font-semibold aria-[current]:text-foreground"
    >
      <Avatar name={member.seed} face={faceOf(member.state)} size={26} />
      <span className="max-w-[24ch] truncate">{member.name}</span>
    </a>)}
  </nav>;
}

function Tab({ view, current, onPick, children }: { view: View; current: View; onPick(view: View): void; children: ReactNode }) {
  const isCurrent = view === current;

  return <button
    type="button"
    role="tab"
    aria-selected={isCurrent}
    onClick={() => onPick(view)}
    className={cn("-mb-px border-b-2 py-2 font-medium transition-colors", isCurrent ? "border-foreground font-[650]" : "border-transparent text-muted-foreground hover:text-foreground")}
  >{children}</button>;
}

function Turns({ turns, title, loaded, components, onAsk }: { turns: Turn[]; title: string; loaded: boolean; components: RuntimeComponentDto[]; onAsk(text: string): void }) {
  if (!loaded && !turns.length) return <ThinkingDots />;

  return <div className="space-y-10">
    {turns.map((turn, index) => <TurnView key={turn.id} turn={turn} components={components} onAsk={onAsk} hideQuestion={index === 0 && turn.question === title} />)}
  </div>;
}

/** Work from another channel, told like a turn of the chat. */
function RunActivity({ detail, title, components, onAsk }: { detail: AgentDetailDto; title: string; components: RuntimeComponentDto[]; onAsk(text: string): void }) {
  const turn = useMemo<Turn>(() => ({
    id: Date.parse(detail.startedAt),
    question: detail.question,
    answer: detail.answer ?? (detail.status === "running" ? undefined : ""),
    error: detail.status === "failed" ? detail.error ?? "Non è riuscito." : undefined,
    steps: detail.steps,
    components: [],
    streaming: detail.status === "running",
    endedAt: detail.endedAt,
  }), [detail]);

  return <TurnView turn={turn} components={components} onAsk={onAsk} hideQuestion={detail.question === title} keepOpen />;
}

function ChildActivity({ steps, agentId, live }: { steps: ChatStep[]; agentId: string; live: boolean }) {
  const now = useNow(live);
  const report = steps.find(({ id }) => id === agentId)?.output;

  return <div className="space-y-5">
    <Timeline steps={rooted(steps, agentId)} streaming={live} now={now} />
    {report ? <TextContentWrapper textMarkdown={report} /> : live ? <ThinkingDots /> : null}
  </div>;
}

/** The steps of one sub-agent, as if it were alone. */
function rooted(steps: ChatStep[], agentId: string): ChatStep[] {
  return steps.filter(({ parentId }) => parentId === agentId).map(({ parentId: _, ...step }) => step);
}

function Gone() {
  return <div className="px-3 pt-6 sm:px-6 lg:pl-10">
    <h1 className="text-2xl font-[650] tracking-[-0.022em]">Questo agente non c’è più</h1>
    <p className="mt-2 max-w-[46ch] text-muted-foreground">Ha finito da tempo o PLAIOS si è riavviato. Le conversazioni restano in <a href="#history" className="text-primary underline underline-offset-[3px]">Cronologia</a>.</p>
    <a href={homeHref} className="mt-4 inline-block font-[550] text-primary hover:underline hover:underline-offset-[3px]">Torna agli agenti</a>
  </div>;
}
