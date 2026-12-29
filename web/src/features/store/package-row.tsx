import { Button } from "@plaios/microfrontend";
import { Package } from "lucide-react";

import { packageHref } from "../../app/routes.js";
import { postJson, useRuntimeMutation } from "../../shared/api.js";
import { kindIcons } from "../../shared/kind-icons.js";
import type { StorePackageDto } from "../../shared/types.js";

/** One plugin of the store: what it does, and a button to add it. */
export function PackageRow({ item, title }: { item: StorePackageDto; title: string }) {
  const install = useRuntimeMutation(() => postJson("/api/store/install", { packageName: item.name, version: item.version }));
  const Icon = item.kinds[0] ? kindIcons[item.kinds[0]] : Package;

  return <li className="flex flex-wrap items-center gap-x-4 py-1">
    <a href={packageHref(item.name)} className="group flex min-w-0 flex-1 items-start gap-3.5 rounded-lg py-2.5">
      <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-primary" />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-[550] decoration-foreground/35 underline-offset-[3px] group-hover:underline">{title}</span>
        {item.description ? <span className="line-clamp-2 text-sm text-muted-foreground">{item.description}</span> : null}
      </span>
    </a>
    {item.installed
      ? <span className={item.updateAvailable ? "text-sm font-[550] text-primary" : "text-sm text-muted-foreground"}>{item.updateAvailable ? `Aggiornabile alla ${item.version}` : "Installato"}</span>
      : <Button variant="outline" size="sm" disabled={install.isPending} aria-label={`Installa ${title}`} onClick={() => install.mutate()}>{install.isPending ? "Installo…" : "Installa"}</Button>}
    {install.error ? <p role="alert" className="basis-full pb-2 text-sm text-destructive">Installazione non riuscita. {install.error.message}</p> : null}
  </li>;
}
