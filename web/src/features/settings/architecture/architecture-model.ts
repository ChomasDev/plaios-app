import type { InterfaceKind } from "../../../shared/types.js";

export interface DiagramNode { kind: InterfaceKind; x: number; y: number; w: number; h: number; wide?: boolean }
export interface DiagramEdge { from: InterfaceKind; to: InterfaceKind; d: string; label: string; lx: number; ly: number; quiet?: boolean }

/** Laid out on a 960×540 canvas (drawn from y=50): the message path runs left to right, models below it, the registry above, storage underneath. */
export const NODES: DiagramNode[] = [
  { kind: "input", x: 20, y: 210, w: 150, h: 64 },
  { kind: "memory", x: 215, y: 210, w: 150, h: 64 },
  { kind: "orchestrator", x: 410, y: 210, w: 150, h: 64 },
  { kind: "agent", x: 605, y: 210, w: 150, h: 64 },
  { kind: "output", x: 800, y: 210, w: 140, h: 64 },
  { kind: "discovery", x: 508, y: 60, w: 150, h: 64 },
  { kind: "action", x: 800, y: 60, w: 140, h: 64 },
  { kind: "system1", x: 410, y: 370, w: 150, h: 64 },
  { kind: "system2", x: 605, y: 370, w: 150, h: 64 },
  { kind: "database", x: 20, y: 470, w: 455, h: 50, wide: true },
  { kind: "env", x: 485, y: 470, w: 455, h: 50, wide: true },
];

export const EDGES: DiagramEdge[] = [
  { from: "input", to: "memory", d: "M170 242H213", label: "messaggio", lx: 192, ly: 232 },
  { from: "memory", to: "orchestrator", d: "M365 242H408", label: "+ contesto", lx: 387, ly: 232 },
  { from: "orchestrator", to: "agent", d: "M560 242H603", label: "decisione", lx: 582, ly: 232 },
  { from: "agent", to: "output", d: "M755 242H798", label: "risposta", lx: 777, ly: 232 },
  { from: "output", to: "memory", d: "M870 210C870 158 290 158 290 208", label: "salva domanda e risposta", lx: 400, ly: 176, quiet: true },
  { from: "discovery", to: "orchestrator", d: "M548 124C548 168 485 166 485 208", label: "cerca", lx: 500, ly: 150 },
  { from: "discovery", to: "agent", d: "M618 124C618 168 680 166 680 208", label: "prende gli strumenti scelti", lx: 690, ly: 150 },
  { from: "agent", to: "action", d: "M735 210C735 140 760 92 798 92", label: "chiama", lx: 770, ly: 140 },
  { from: "action", to: "discovery", d: "M800 80H660", label: "si registra", lx: 730, ly: 72, quiet: true },
  { from: "orchestrator", to: "system1", d: "M470 274V368", label: "sì o no", lx: 470, ly: 322 },
  { from: "orchestrator", to: "system2", d: "M530 274C530 330 630 318 645 368", label: "se serve", lx: 590, ly: 318 },
  { from: "agent", to: "system2", d: "M700 274V368", label: "ragiona e usa strumenti", lx: 700, ly: 322 },
  { from: "memory", to: "database", d: "M290 274V468", label: "grafo", lx: 290, ly: 372 },
  { from: "input", to: "database", d: "M95 274V468", label: "automazioni", lx: 95, ly: 372, quiet: true },
];

/** The one path every message travels, for the pulse that rides along it. */
export const MESSAGE_PATH = "M170 242H800";

export const DESCRIPTIONS: Record<InterfaceKind, string> = {
  input: "Da dove arrivano i messaggi: Telegram, le API, le automazioni e questa pagina. Ognuno gira per conto suo e riparte un secondo dopo un errore.",
  memory: "Prima di ogni risposta ricorda la conversazione e i fatti utili. Dopo, salva quello che vale la pena tenere.",
  orchestrator: "Decide quali strumenti può usare l’agente, dove va la risposta e cosa ricordare. A volte può anche fare a meno del modello.",
  agent: "Fa lavorare il modello con gli strumenti scelti, fino a 100 passi, oppure chiama uno strumento direttamente.",
  output: "Consegna la risposta. Se l’uscita è una sola la scrive mentre arriva, se sono di più mandano il testo finito.",
  discovery: "L’elenco di tutti gli strumenti attivi. L’orchestrazione ci cerca dentro, l’agente prende solo quelli scelti.",
  action: "Quello che l’agente può fare: casa, SSH, ricerche, file e altro. Ogni strumento si registra da solo nel catalogo.",
  system1: "Risponde in fretta a domande sì o no e a scelte semplici, quindi l’orchestrazione lo sente per primo.",
  system2: "Scrive le risposte e usa gli strumenti. Decide anche al posto del modello rapido quando quello non basta.",
  database: "SQLite, con uno spazio separato per ogni componente. Qui stanno la memoria e le automazioni.",
  env: "Configurazione e chiavi di ogni componente, lette dal processo e dal file .env.",
  events: "Avvisa i componenti che ascoltano quando qualcosa cambia.",
  approvals: "Controlla le azioni delicate prima che uno strumento parta.",
  context: "Aggiunge a una richiesta il contesto del progetto e delle abilità.",
};
