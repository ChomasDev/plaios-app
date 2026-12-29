import { useHostSettings } from "../../shared/api.js";
import type { RuntimeComponentDto } from "../../shared/types.js";
import { Page } from "../../shared/ui/page.js";
import { Stage } from "./stage.js";
import { STAGES } from "./stages.js";

export function BuildView({ components }: { components: RuntimeComponentDto[] }) {
  const settings = useHostSettings();
  const slots = settings.data?.slots ?? [];
  return <Page title="Build" intro="Configura i componenti dell’agente. Apri una scheda per gestirla oppure aggiungi un plugin dallo Store.">
    <ol className="relative ml-1 border-l pl-4 sm:ml-2 sm:pl-8">
      {STAGES.map((stage, index) => <Stage key={stage.title} stage={stage} index={index} components={components} slots={slots} />)}
    </ol>
  </Page>;
}
