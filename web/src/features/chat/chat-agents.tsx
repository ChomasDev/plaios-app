import { Users } from "lucide-react";
import { useEffect, useState } from "react";

import type { ChatStep as Step } from "../../shared/types.js";
import { Avatar, type Face } from "../../shared/ui/avatar.js";
import { Elapsed } from "../agents/elapsed.js";
import { briefOf, toolName } from "../agents/step-labels.js";
import type { Turn } from "../conversations/use-conversations.js";
import { Panel } from "../windows/floating-window.js";
import { focusStep } from "./work-log.js";

const SIZE = { width: 320, height: 300 };

/** The sub-agents of the latest answer that started any, in a window that can be moved around or out of the page. */
export function ChatAgents({ turns }: { turns: Turn[] }) {
  const [followed, setFollowed] = useState<number>();
  const turn = [...turns].reverse().find(({ steps }) => steps?.some(({ kind }) => kind === "agent"));
  const steps = turn?.steps ?? [];
  const agents = steps.filter(({ kind }) => kind === "agent");
  const working = turn?.streaming && agents.length > 0 ? turn.id : undefined;
  // It opens when the work starts and stays until it is closed. Work already over is told by the answer's own log.
  useEffect(() => { if (working) setFollowed(working); }, [working]);
  if (!turn || followed !== turn.id) return null;

  return <Panel id="chat-agents" side="top" title="Subagenti" icon={Users} size={SIZE} onClose={() => setFollowed(undefined)}>
    <ul className="px-2 pb-2">
      {agents.map((agent) => <li key={agent.id}><ChatAgent agent={agent} steps={steps} /></li>)}
    </ul>
  </Panel>;
}

const FACES: Record<Step["status"], Face> = { running: "work", done: "rest", failed: "fail" };

function ChatAgent({ agent, steps }: { agent: Step; steps: readonly Step[] }) {
  const latest = steps.filter(({ parentId }) => parentId === agent.id).at(-1);
  const doing = agent.status === "done" ? "Ha consegnato il resoconto"
    : agent.status === "failed" ? agent.detail ?? "Non è riuscito"
    : !latest ? "Legge il compito"
    : latest.kind === "thought" ? "Ragiona"
    : [toolName(latest.label), briefOf(latest.input ?? latest.detail)].filter(Boolean).join(": ");

  return <button type="button" onClick={() => focusStep(agent.id)} className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-foreground/5">
    <Avatar name={agent.label} face={FACES[agent.status]} size={30} />
    <span className="min-w-0 flex-1">
      <span className="block truncate text-[15px] font-[550]">{agent.label}</span>
      <span className="block truncate text-sm text-muted-foreground">{doing}</span>
    </span>
    {agent.startedAt ? <span className="shrink-0 text-sm text-muted-foreground"><Elapsed from={agent.startedAt} to={agent.endedAt} /></span> : null}
  </button>;
}
