import { formatElapsed } from "../../shared/format.js";
import { useNow } from "../../shared/use-now.js";

/** How long something took, or how long it has been going on. */
export function Elapsed({ from, to }: { from: string; to?: string }) {
  const now = useNow(!to);

  return <span>{formatElapsed((to ? Date.parse(to) : now) - Date.parse(from))}</span>;
}
