import type { InterfaceKind } from "../../shared/types.js";

export interface StageSpec { title: string; hint: string; kinds: InterfaceKind[] }

/** The components in the order a message meets them. */
export const STAGES: StageSpec[] = [
  { title: "Ingressi", hint: "Da dove arrivano le richieste", kinds: ["input"] },
  { title: "Uscite", hint: "Dove ricevi le risposte", kinds: ["output"] },
  { title: "Strumenti", hint: "Cosa può fare l’agente", kinds: ["action"] },
  { title: "Modelli", hint: "Chi ragiona e chi sceglie gli strumenti", kinds: ["system2", "system1", "agent", "orchestrator"] },
  { title: "Memoria e dati", hint: "Cosa ricorda e dove lo conserva", kinds: ["memory", "database", "discovery"] },
  { title: "Coordinamento", hint: "Eventi, contesto, approvazioni e credenziali", kinds: ["events", "context", "approvals", "env"] },
];
