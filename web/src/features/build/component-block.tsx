import { cn } from "@plaios/microfrontend";
import { motion } from "framer-motion";

import { openComponent } from "../../app/routes.js";
import { componentHealth, healthLabels } from "../../shared/health.js";
import { TOGGLE_KINDS, type RuntimeComponentDto } from "../../shared/types.js";
import { StatusDot } from "../../shared/ui/status-dot.js";
import { EnabledSwitch } from "./enabled-switch.js";

export function ComponentBlock({ component, duplicate }: { component: RuntimeComponentDto; duplicate?: boolean }) {
  const health = componentHealth(component);
  const toggle = TOGGLE_KINDS.includes(component.kind);

  return <motion.div
    whileHover={{ y: -2 }}
    transition={{ duration: 0.15 }}
    className={cn(
      "grid min-w-0 max-w-full flex-[1_1_17rem] items-center gap-x-2 rounded-2xl border bg-card px-4 py-3 shadow-xs transition-[border-color,box-shadow] hover:border-foreground/25 hover:shadow-sm",
      "grid-cols-[minmax(0,1fr)_auto] [&>[data-enabled-control]]:contents [&_[role=alert]]:mt-2 [&_[role=alert]]:max-w-full",
      health === "off" && "bg-muted/30",
    )}
  >
    <button
      type="button"
      onClick={() => openComponent(component.instanceId)}
      className="flex min-h-11 min-w-0 items-center gap-3 text-left"
      title={"Gestisci " + component.instanceId}
    >
      <StatusDot health={health} />
      <span className="min-w-0 [overflow-wrap:anywhere]">
        <span className="block text-sm font-medium">{component.id}</span>
        {duplicate && <span className="block text-xs text-muted-foreground">{component.instanceId}</span>}
        <span className="block text-xs leading-5 text-muted-foreground">
          {healthLabels[health]} · {component.channel ?? component.version}
        </span>
      </span>
    </button>
    {toggle ? <EnabledSwitch component={component} /> : null}
  </motion.div>;
}
