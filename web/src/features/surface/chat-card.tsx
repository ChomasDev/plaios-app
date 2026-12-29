import { ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";

import { mainHref } from "../../app/routes.js";
import type { RuntimeComponentDto } from "../../shared/types.js";
import { appsFor } from "../apps/apps-model.js";
import { useMainEntries } from "../apps/use-apps.js";

/** A plugin's compact `Chat` view inside an answer: a line sets it apart from the text, its name opens the whole page. */
export function ChatCard({ component, children }: { component: RuntimeComponentDto; children: ReactNode }) {
  const { title } = appsFor([component], useMainEntries().data ?? [], [])[0]!;

  return <section className="face-in border-t pt-3">
    <a href={mainHref(component.instanceId)} className="flex w-fit items-center gap-1 rounded-md text-sm font-[550] text-primary hover:underline hover:underline-offset-[3px]">
      {title}<ArrowUpRight aria-hidden="true" className="size-[15px]" />
    </a>
    {/* These views bring their own margins, which here would step them in from the text around. */}
    <div className="-mx-5">{children}</div>
  </section>;
}
