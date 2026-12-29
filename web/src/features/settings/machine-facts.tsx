import { Facts } from "@plaios/microfrontend";

import { useTelemetry } from "../../shared/api.js";
import { formatBytes, formatDuration } from "../../shared/format.js";
import type { HostSettingsDto } from "../../shared/types.js";
import { Section } from "../../shared/ui/section.js";

/** The computer PLAIOS runs on. */
export function MachineFacts({ settings }: { settings: HostSettingsDto }) {
  const telemetry = useTelemetry().data;
  const { server, configPath } = settings;

  return <Section title="Il computer di PLAIOS">
    <Facts items={[
      ...(telemetry ? [
        { label: "Nome", value: `${telemetry.host.hostname}, ${telemetry.host.platform}` },
        { label: "Acceso da", value: formatDuration(telemetry.uptimeSec) },
        { label: "Risposte date", value: telemetry.runs.failed ? `${telemetry.runs.total}, ${telemetry.runs.failed} non riuscite` : telemetry.runs.total },
        { label: "Carico", value: `${telemetry.host.loadavg[0].toFixed(2)} su ${telemetry.host.cpus} core` },
        { label: "Memoria usata", value: formatBytes(telemetry.host.rss) },
        { label: "Node", value: telemetry.host.node },
      ] : []),
      { label: "Indirizzo", value: `${server.host}:${server.port}` },
      { label: "Configurazione", value: configPath },
    ]} />
  </Section>;
}
