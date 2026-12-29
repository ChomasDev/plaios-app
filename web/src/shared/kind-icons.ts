import {
  BookMarked, Brain, Clapperboard, Compass, Contact, Database, GitBranch, GraduationCap,
  Inbox, KeyRound, Layers, ListChecks, Monitor, Moon, Notebook, Radio, Route, Send,
  ShieldCheck, Sunrise, Telescope, Wallet, Workflow, Wrench, Zap, type LucideIcon,
} from "lucide-react";

import type { InterfaceKind } from "./types.js";

export const kindIcons: Record<InterfaceKind, LucideIcon> = {
  events: Radio,
  approvals: ShieldCheck,
  context: Layers,
  env: KeyRound,
  system1: Zap,
  system2: Brain,
  discovery: Compass,
  database: Database,
  memory: BookMarked,
  orchestrator: Route,
  agent: Workflow,
  input: Inbox,
  output: Send,
  action: Wrench,
};

const symbols = new Map<string, LucideIcon>([
  ["clapperboard", Clapperboard], ["shield-check", ShieldCheck], ["wallet", Wallet],
  ["sunrise", Sunrise], ["git-branch", GitBranch], ["moon", Moon], ["radio", Radio],
  ["list-checks", ListChecks], ["contact", Contact], ["telescope", Telescope],
  ["monitor", Monitor], ["notebook", Notebook], ["graduation-cap", GraduationCap],
]);

/** Local symbols only. A summary cannot make the page load a remote image or script. */
export function panelIcon(kind: InterfaceKind, icon?: string): LucideIcon {
  return symbols.get(icon ?? "") ?? kindIcons[kind];
}
