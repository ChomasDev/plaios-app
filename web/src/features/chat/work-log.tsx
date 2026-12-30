import { cn } from "@plaios/microfrontend";
import { Check, ChevronRight, Hourglass, LoaderCircle, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { formatElapsed, formatTime } from "../../shared/format.js";
import type { ChatStep as Step, PlanItem } from "../../shared/types.js";
import { useNow } from "../../shared/use-now.js";
import { briefOf, stepIcon, toolName } from "../agents/step-labels.js";

/**
 * What the agent did for one answer: a line with the time it took, its checklist, then one row per action.
 * It is open while the agent works and folds when the answer is in.
 */
export function WorkLog({ steps, streaming, startedAt, endedAt, keepOpen = false }: {
  steps: Step[];
  streaming: boolean;
  startedAt?: number;
  endedAt?: string;
  /** The activity is what the reader came for, so it never folds by itself. */
  keepOpen?: boolean;
}) {
  const [open, setOpen] = useState(streaming || keepOpen);
  useEffect(() => { if (!streaming && !keepOpen) setOpen(false); }, [streaming, keepOpen]);
  useFocus((id) => { if (steps.some((step) => step.id === id)) setOpen(true); });
  const now = useNow(streaming);
  // The whole turn, from the question to the end of the answer; steps alone miss the model's own time.
  const started = startedAt ?? Math.min(...times(steps, "startedAt"));
  const ended = endedAt ? Date.parse(endedAt) : Math.max(...times(steps, "endedAt"));
  const elapsed = (streaming ? now : ended) - started;
  const plan = steps.find(({ kind }) => kind === "todo")?.items;
  const actions = steps.filter(({ kind }) => kind === "tool" || kind === "agent").length;
  const failed = steps.filter(({ status }) => status === "failed").length;

  return <div className="text-[15px]">
    <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="group flex items-center gap-1.5 rounded-md text-sm text-muted-foreground transition-colors hover:text-foreground">
      <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} />
      <span className={cn(streaming && "shimmer-text")}>
        {streaming ? "Al lavoro da" : "Ha lavorato"} {Number.isFinite(elapsed) ? formatElapsed(elapsed) : ""}
        {!streaming && actions ? <>, {actions === 1 ? "un’azione" : `${actions} azioni`}{failed ? <span className="text-destructive">, {failed === 1 ? "una non riuscita" : `${failed} non riuscite`}</span> : null}</> : null}
      </span>
    </button>
    {plan ? <PlanChecklist items={plan} /> : null}
    {open ? <Timeline steps={steps} streaming={streaming} now={now} /> : null}
  </div>;
}

type Entry = { type: "step"; step: Step } | { type: "group"; steps: Step[] };

const childrenOf = (steps: Step[], id: string) => steps.filter(({ parentId }) => parentId === id).length;

/** Rows under one parent. Plain tool calls in a row become one group, so a long search does not bury the rest. */
function entriesOf(steps: Step[], parentId: string | undefined): Entry[] {
  const own = steps.filter((step) => step.parentId === parentId && step.kind !== "todo" && step.kind !== "plan");
  const entries: Entry[] = [];

  for (const step of own) {
    const last = entries.at(-1);
    const isPlain = step.kind === "tool" && !childrenOf(steps, step.id);
    if (isPlain && last?.type === "group" && last.steps[0]!.label === step.label) last.steps.push(step);
    else if (isPlain && last?.type === "step" && last.step.kind === "tool" && last.step.label === step.label && !childrenOf(steps, last.step.id)) {
      entries[entries.length - 1] = { type: "group", steps: [last.step, step] };
    } else entries.push({ type: "step", step });
  }

  return entries;
}

/** The actions under one parent: the whole answer, or a single sub-agent. */
export function Timeline({ steps, parentId, streaming, now }: { steps: Step[]; parentId?: string; streaming: boolean; now: number }) {
  const entries = entriesOf(steps, parentId);
  if (!entries.length) return null;

  return <ol className={cn("min-w-0", parentId ? "ml-[11px] border-l pl-3" : "mt-1.5")}>
    {entries.map((entry) => entry.type === "group"
      ? <ToolGroup key={entry.steps[0]!.id} group={entry.steps} streaming={streaming} now={now} />
      : <StepItem key={entry.step.id} step={entry.step} steps={steps} streaming={streaming} now={now} />)}
  </ol>;
}

function ToolGroup({ group, streaming, now }: { group: Step[]; streaming: boolean; now: number }) {
  const running = streaming && group.some(({ status }) => status === "running");
  const [open, setOpen] = useState(running);
  useEffect(() => { if (!running) setOpen(false); }, [running]);
  const first = group[0]!;
  const failed = group.filter(({ status }) => status === "failed").length;
  const waiting = group.filter(({ approvalId }) => approvalId).length;
  const aside = failed ? <span className="text-destructive">{failed === 1 ? "una non riuscita" : `${failed} non riuscite`}</span>
    : waiting ? <span className="text-warning">{waiting === 1 ? "una aspetta il tuo permesso" : `${waiting} aspettano il tuo permesso`}</span> : undefined;

  return <li>
    <Row icon={<StepMark step={first} running={running} />} open={open} onToggle={() => setOpen(!open)} aside={aside}>
      <b className={cn("font-[550]", running && "shimmer-text")}>{toolName(first.label)}</b> <span className="text-muted-foreground">{group.length} volte</span>
    </Row>
    {open ? <ol className="pl-[34px]">{group.map((step) => <StepItem key={step.id} step={step} steps={group} streaming={streaming} now={now} />)}</ol> : null}
  </li>;
}

function StepItem({ step, steps, streaming, now }: { step: Step; steps: Step[]; streaming: boolean; now: number }) {
  // A step still "running" once the turn ended simply finished unreported.
  const status = step.status === "running" && !streaming ? "done" : step.status;
  const running = status === "running";
  const failed = status === "failed";
  const nested = childrenOf(steps, step.id);
  // The tool that started the sub-agents: they say more than its raw input.
  const isTeam = step.kind === "tool" && nested > 0;
  // The row already gives a working agent's task.
  const isQuiet = isTeam || step.kind === "agent" && running;
  const isWaiting = step.approvalId !== undefined;
  // Sub-agents stay open while they work; failures open so the error shows.
  const [open, setOpen] = useState(failed);
  useEffect(() => { if (nested) setOpen(running); }, [nested > 0, running]);
  const row = useRef<HTMLLIElement>(null);
  useFocus((id) => {
    if (id !== step.id) return;

    setOpen(true);
    // After the log and this row have opened.
    setTimeout(() => row.current?.scrollIntoView({ behavior: "smooth", block: "center" }), 60);
  });
  const started = step.startedAt;
  const aside = !started ? undefined : running ? formatElapsed(now - Date.parse(started)) : formatTime(started);
  const about = failed ? step.detail : isTeam ? (nested === 1 ? "un compito" : `${nested} compiti`) : briefOf(step.input ?? step.detail);

  return <li ref={row}>
    <Row icon={<StepMark step={step} running={running} failed={failed} waiting={isWaiting} />} open={open} onToggle={nested || step.input || step.output ? () => setOpen(!open) : undefined} aside={aside}>
      {step.kind === "thought"
        ? <span className={running ? "shimmer-text" : "text-muted-foreground"}>{running ? "Ragiona" : "Ha ragionato"}</span>
        : <>
          <b className={cn("font-[550]", running && "shimmer-text", failed && "text-destructive")}>{step.kind === "agent" ? step.label : toolName(step.label)}</b>
          {isWaiting ? <span className="ml-1.5 text-warning">non ancora partito, aspetta il tuo permesso</span>
            : about ? <span className={cn("ml-1.5", failed ? "text-destructive" : "text-muted-foreground")}>{about}</span> : null}
        </>}
    </Row>
    {open ? <>
      {nested ? <Timeline steps={steps} parentId={step.id} streaming={streaming} now={now} /> : null}
      {isQuiet && !failed ? null : <Details step={step} failed={failed} />}
    </> : null}
  </li>;
}

function StepMark({ step, running, failed, waiting }: { step: Step; running: boolean; failed?: boolean; waiting?: boolean }) {
  if (running) return <LoaderCircle aria-label="In corso" className="size-4 animate-spin" />;
  if (waiting) return <Hourglass aria-label="In attesa" className="size-4 text-warning" />;
  if (failed) return <X aria-label="Non riuscita" className="size-4 text-destructive" />;

  const Icon = stepIcon(step);

  return <Icon className="size-4" />;
}

/** The full detail under a row: a thought as prose, a call's input and output as they are. */
function Details({ step, failed }: { step: Step; failed: boolean }) {
  if (step.kind === "thought") {
    return step.output ? <p className="max-h-96 max-w-[62ch] overflow-auto py-1 pr-1 pl-[34px] text-sm leading-6 whitespace-pre-wrap text-muted-foreground select-text">{step.output.trim()}</p> : null;
  }
  if (!step.input && !step.output) return null;

  return <div className="ml-[34px] flex max-h-96 flex-col gap-3 overflow-auto py-1.5 pr-1 font-mono text-xs leading-5 select-text">
    {step.input ? <pre className="break-words whitespace-pre-wrap">{formatInput(step.input)}</pre> : null}
    {step.output ? <pre className={cn("break-words whitespace-pre-wrap", failed ? "text-destructive" : "text-muted-foreground")}>{step.output}</pre> : null}
  </div>;
}

function Row({ icon, open, onToggle, aside, children }: { icon: ReactNode; open: boolean; onToggle?: () => void; aside?: ReactNode; children: ReactNode }) {
  return <button
    type="button"
    disabled={!onToggle}
    aria-expanded={onToggle ? open : undefined}
    onClick={onToggle}
    className="group/row flex min-h-9 w-full min-w-0 items-center gap-3 rounded-lg py-1 text-left disabled:cursor-default"
  >
    <span className="grid size-[22px] shrink-0 place-items-center text-muted-foreground">{icon}</span>
    <span className="min-w-0 flex-1 truncate decoration-foreground/35 underline-offset-[3px] group-enabled/row:group-hover/row:underline">{children}</span>
    {aside ? <span className="shrink-0 text-[13px] text-muted-foreground">{aside}</span> : null}
  </button>;
}

/** The agent's own checklist, above its actions. */
function PlanChecklist({ items }: { items: PlanItem[] }) {
  return <ul aria-label="Piano" className="my-3 space-y-1.5">
    {items.map((item, index) => <li key={index} className="flex items-start gap-3">
      <span className={cn("mt-[3px] ml-[3px] grid size-4 shrink-0 place-items-center rounded-full border-[1.5px]", item.status === "done" ? "border-primary bg-primary text-primary-foreground" : item.status === "in_progress" ? "border-primary" : "border-foreground/30")}>
        {item.status === "done" ? <Check className="size-2.5" strokeWidth={4} /> : item.status === "in_progress" ? <span className="size-1.5 rounded-full bg-primary" /> : null}
      </span>
      <span className={cn(item.status === "done" && "text-muted-foreground", item.status === "in_progress" && "font-[550]")}>{item.text}</span>
    </li>)}
  </ul>;
}

/** A command call reads as the command line; anything else as its JSON. */
function formatInput(input: string): string {
  try {
    const value = JSON.parse(input) as { command?: unknown; args?: unknown } | null;
    if (typeof value?.command === "string") return `$ ${[value.command, ...(Array.isArray(value.args) ? value.args.map(String) : [])].join(" ")}`;
  } catch {
    // Plain text, or JSON cut by the host: it shows as it is.
  }

  return input;
}

const FOCUS_EVENT = "plaios:focus-step";

/** Opens the work log at one step, from outside it (the window of the sub-agents). */
export function focusStep(id: string): void {
  window.dispatchEvent(new CustomEvent(FOCUS_EVENT, { detail: id }));
}

function useFocus(onFocus: (id: string) => void): void {
  const handler = useRef(onFocus);
  handler.current = onFocus;
  useEffect(() => {
    const listener = (event: Event) => handler.current(String((event as CustomEvent).detail));
    window.addEventListener(FOCUS_EVENT, listener);
    return () => window.removeEventListener(FOCUS_EVENT, listener);
  }, []);
}

function times(steps: Step[], key: "startedAt" | "endedAt"): number[] {
  return steps.flatMap((step) => step[key] ? [Date.parse(step[key])] : []);
}
