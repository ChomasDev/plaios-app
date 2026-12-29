import type { ReactNode } from "react";

/** One line saying what happened, why, and an optional way forward. */
export function EmptyState({ title, hint, children }: { title: string; hint?: ReactNode; children?: ReactNode }) {
  return <div className="py-8">
    <p className="font-semibold">{title}</p>
    {hint ? <p className="mt-1 max-w-[52ch] text-muted-foreground">{hint}</p> : null}
    {children ? <div className="mt-4">{children}</div> : null}
  </div>;
}
