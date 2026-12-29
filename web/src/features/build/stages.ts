import type { InterfaceKind } from "../../shared/types.js";

export interface StageSpec { title: string; hint: string; kinds: InterfaceKind[] }

export const STAGES: StageSpec[] = [
  { title: "Ingressi", hint: "Dove arrivano i messaggi e le richieste automatiche", kinds: ["input"] },
  { title: "Instradamento", hint: "Come l’agente interpreta le richieste e sceglie gli strumenti", kinds: ["orchestrator", "system1"] },
  { title: "Elaborazione", hint: "Come l’agente usa il modello per preparare le risposte", kinds: ["system2", "agent"] },
  { title: "Strumenti", hint: "Le operazioni che l’agente può eseguire", kinds: ["action"] },
  { title: "Dati e memoria", hint: "Memoria, database e catalogo degli strumenti", kinds: ["memory", "database", "discovery"] },
  { title: "Uscite", hint: "Dove ricevi le risposte", kinds: ["output"] },
  { title: "Coordinamento", hint: "Eventi, contesto e approvazioni", kinds: ["events", "context", "approvals"] },
  { title: "Ambiente", hint: "Variabili di configurazione e credenziali", kinds: ["env"] },
];

export const TILE = "grid min-h-11 min-w-0 max-w-full place-items-center rounded-2xl border border-dashed px-4 py-3 text-sm text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground disabled:opacity-50";
