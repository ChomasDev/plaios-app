import type { InterfaceKind, RuntimeComponentDto } from "./types.js";

export type Health = "online" | "error" | "off";

export const healthLabels: Record<Health, string> = {
  online: "Attivo",
  off: "Disattivato",
  error: "Da verificare",
};

export const kindLabels: Record<InterfaceKind, string> = {
  env: "Ambiente",
  system1: "Modello rapido",
  system2: "Modello",
  database: "Database",
  memory: "Memoria",
  discovery: "Catalogo",
  approvals: "Approvazioni",
  events: "Eventi",
  context: "Contesto",
  input: "Ingresso",
  output: "Uscita",
  action: "Strumento",
  orchestrator: "Orchestrazione",
  agent: "Agente",
};

export function componentHealth(component: Pick<RuntimeComponentDto, "enabled" | "runtimeError" | "webPortError">): Health {
  if (component.enabled === false) return "off";
  if (component.runtimeError || component.webPortError) return "error";
  return "online";
}

export function componentIssue(message: string, disablingInput = false) {
  if (message.includes("A paired action requires an active input")) {
    return disablingInput
      ? "Disattiva prima l’azione associata a questo ingresso."
      : "Attiva prima l’ingresso dello stesso canale.";
  }

  if (message.includes("A paired output requires an active input")) {
    return disablingInput
      ? "Disattiva prima l’uscita associata a questo ingresso."
      : "Attiva prima l’ingresso dello stesso canale.";
  }

  const missing = /Missing required config (\S+)(?: \(([^)]+)\))?/.exec(message);
  if (missing) return "Configura il campo " + missing[1] + (missing[2] ? " (" + missing[2] + ")" : "") + ".";

  if (message === "Failed to fetch") return "Controlla la connessione a PLAIOS e riprova.";

  return message;
}
