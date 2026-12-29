import type { ReactNode } from "react";

export function Section({ title, hint, aside, children }: { title: string; hint?: ReactNode; aside?: ReactNode; children: ReactNode }) {
  return <section className="mt-9 first:mt-0">
    <div className="mb-3 flex items-baseline justify-between gap-4">
      <h2 className="font-[650]">{title}</h2>
      {aside}
    </div>
    {hint ? <p className="-mt-2 mb-3 max-w-[60ch] text-sm text-muted-foreground">{hint}</p> : null}
    {children}
  </section>;
}
