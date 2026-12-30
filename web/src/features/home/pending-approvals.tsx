import { useEffect } from "react";

import type { ChatStep } from "../../shared/types.js";
import type { useApps } from "../apps/use-apps.js";
import { TodoItem } from "./home-items.js";
import type { Home } from "./use-home.js";

const nothing = () => undefined;

/** What this work is waiting for, with the same buttons as the home, right under the answer. */
export function PendingApprovals({ steps, home, apps }: { steps: readonly ChatStep[]; home: Home; apps: ReturnType<typeof useApps> }) {
  const ids = steps.flatMap(({ approvalId }) => approvalId ? [approvalId] : []);
  const items = home.todo.filter(({ id }) => ids.includes(id));
  const { refresh } = home;
  const latest = ids.at(-1);

  // The home asks again every half a minute: a request just made would come late.
  useEffect(() => { if (latest) refresh(); }, [latest, refresh]);

  if (!items.length) return null;

  return <ul aria-label="Aspettano il tuo permesso" className="mt-6">
    {items.map((item) => <TodoItem key={home.keyOf(item)} item={item} home={home} app={apps.find(item.instanceId)} onStart={nothing} onOffer={nothing} />)}
  </ul>;
}
