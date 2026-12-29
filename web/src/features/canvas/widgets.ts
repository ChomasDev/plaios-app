import type { MainEntry } from "@plaios/core/domain";
import type { RuntimeComponentDto } from "../../shared/types.js";

/** Only explicitly published widgets may load a module or data bridge on Canvas. */
export function canvasWidgets(
  components: readonly RuntimeComponentDto[],
  entries: readonly MainEntry[],
  visible: ReadonlySet<string>,
) {
  const active = components.filter((component) => component.enabled && !component.runtimeError);
  const widgets = active.filter(({ web }) => web?.canvas === "scene" || web?.canvas === "chat");
  const linked = new Set(active.filter(({ web }) => !web?.canvas).map(({ instanceId }) => instanceId));
  const summaries = entries.filter(({ instanceId, summary }) =>
    linked.has(instanceId) && !visible.has(instanceId)
      && (summary.status === "attention" || summary.status === "busy" || summary.items?.length
        || summary.metrics?.length || summary.description?.trim()),
  );

  return { widgets, summaries };
}
