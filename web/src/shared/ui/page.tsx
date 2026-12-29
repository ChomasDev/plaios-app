import { cn } from "@plaios/microfrontend";
import type { ReactNode } from "react";

/** `title` is for screen readers only where a tab right above already shows it. */
export function Page({ title, isTitled = true, aside, children }: { title: string; isTitled?: boolean; aside?: ReactNode; children?: ReactNode }) {
  return <div className="mx-auto w-full max-w-3xl px-3 pt-6 pb-28 sm:px-6">
    <header className={cn("flex flex-wrap items-end justify-between gap-x-6 gap-y-3", (isTitled || aside) && "mb-6")}>
      <h1 className={isTitled ? "text-[26px] leading-[1.15] font-[650] tracking-[-0.028em]" : "sr-only"}>{title}</h1>
      {aside}
    </header>
    {children}
  </div>;
}
