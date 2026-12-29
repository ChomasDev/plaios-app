import {
  BookMarked, Brain, Clock, Code2, Globe, House, Image, ListChecks, Mail, MonitorCog, NotebookPen,
  Send, SquareTerminal, Users, Wrench, type LucideIcon,
} from "lucide-react";

import type { ChatStep } from "../../shared/types.js";

/** The host's own tools and the plugins' ones, in the owner's words. A tool not listed here shows its own name. */
const TOOLS: Record<string, [name: string, icon: LucideIcon]> = {
  search_web: ["Ricerca sul web", Globe],
  web_search: ["Ricerca sul web", Globe],
  run_subagents: ["Lavoro affidato ai subagenti", Users],
  run_cli_command: ["Comando nel terminale", SquareTerminal],
  read_conversations: ["Ricerca nelle conversazioni", BookMarked],
  read_capability_docs: ["Istruzioni di uno strumento", BookMarked],
  memory_retrieval: ["Ricerca nella memoria", BookMarked],
  memory_graph_write: ["Nota nella memoria", NotebookPen],
  propose_memories: ["Ricordi da confermare", NotebookPen],
  manage_lists: ["Liste", ListChecks],
  manage_cronjobs: ["Lavori programmati", Clock],
  manage_missions: ["Missioni", ListChecks],
  manage_predictions: ["Abitudini", Clock],
  manage_personal_crm: ["Persone e promemoria", NotebookPen],
  manage_reflection: ["Riflessione notturna", NotebookPen],
  manage_skills: ["Procedure imparate", BookMarked],
  manage_research_watch: ["Ricerche seguite", Globe],
  manage_github_guardian: ["Controllo di GitHub", Code2],
  manage_creator_studio: ["Creator Studio", Image],
  read_daily_briefing: ["Briefing del giorno", NotebookPen],
  read_agent_budget: ["Budget degli agenti", ListChecks],
  read_email: ["Lettura della posta", Mail],
  project_brain: ["Conoscenza dei progetti", BookMarked],
  control_t3_code: ["T3 Code", Code2],
  control_mac: ["Controllo del Mac", MonitorCog],
  control_home_assistant: ["Casa", House],
  control_home_assistant_jev: ["Casa", House],
  control_remote_computer: ["Computer remoto", SquareTerminal],
  control_remote_computer_jev: ["Computer remoto", SquareTerminal],
  send_whatsapp_message: ["Messaggio WhatsApp", Send],
  send_telegram_update: ["Aggiornamento su Telegram", Send],
  send_telegram_media: ["File su Telegram", Send],
  research_tiktok_series_episode: ["Ricerca per la serie", Globe],
  open_gods_eye_view: ["Mappa dal vivo", Globe],
};

/** Which argument says what a call is about, the most telling first. */
const TELLING = ["query", "command", "title", "question", "prompt", "text", "task", "name", "listName", "path", "url", "entity", "action"];

/** `my_tool` → "My tool", unless it has a name of its own. */
export function toolName(label: string): string {
  const known = TOOLS[label]?.[0];
  if (known) return known;

  const words = label.replace(/[_.-]+/g, " ").trim();

  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function stepIcon({ kind, label }: Pick<ChatStep, "kind" | "label">): LucideIcon {
  if (kind === "thought") return Brain;
  if (kind === "agent") return Users;

  const known = TOOLS[label]?.[1];
  if (known) return known;
  if (isCommand(label)) return SquareTerminal;
  if (/search|web|browse|fetch/i.test(label)) return Globe;
  if (/memory|conversation|retrieval/i.test(label)) return BookMarked;
  if (/home|light|device/i.test(label)) return House;
  if (/cron|schedule/i.test(label)) return Clock;
  if (/code|repo|git/i.test(label)) return Code2;

  return Wrench;
}

function isCommand(label: string): boolean {
  return /cli|command|shell|ssh|exec|terminal/i.test(label);
}

/** The words of a call instead of its JSON, which may arrive cut. */
export function briefOf(detail: string | undefined): string {
  if (!detail?.trimStart().startsWith("{")) return detail ?? "";

  for (const key of TELLING) {
    const value = new RegExp(`"${key}":\\s*"((?:[^"\\\\]|\\\\.)*)`).exec(detail)?.[1];
    if (value) return value.replace(/\\n/g, " ").replace(/\\(["\\/])/g, "$1");
  }

  return "";
}
