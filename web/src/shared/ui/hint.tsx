import type { ReactNode } from "react";

/** Quiet one-liner while something loads. */
export function Hint({ children }: { children: ReactNode }) {
  return <p role="status" className="py-2 text-muted-foreground">{children}</p>;
}
