import type { HomeOverviewEntry } from "@plaios/core/domain";
import { cn } from "@plaios/microfrontend";
import { useQuery } from "@tanstack/react-query";
import type { MouseEvent, ReactNode } from "react";

import { mainHref } from "../../app/routes.js";
import { requestJson } from "../../shared/api.js";
import { formatAgo } from "../../shared/format.js";
import { useAppWindow } from "../apps/use-app-window.js";
import type { Apps } from "../apps/use-apps.js";

/** What stays in sight when nobody is working: spending, builds and whatever else a component keeps an eye on. */
export function Overview({ apps }: { apps: Apps }) {
  const { data = [] } = useQuery({
    queryKey: ["home-overview"],
    queryFn: ({ signal }) => requestJson<HomeOverviewEntry[]>("/api/home/overview", { signal }),
    refetchInterval: 60_000,
    retry: 1,
  });
  if (!data.length) return null;

  return <div className="order-last mt-12 grid gap-x-14 gap-y-10 sm:grid-cols-2 lg:order-none">
    {data.map((entry) => <Entry key={entry.instanceId} entry={entry} apps={apps} />)}
  </div>;
}

function Entry({ entry, apps }: { entry: HomeOverviewEntry; apps: Apps }) {
  const { instanceId, title, value, detail, trend, items } = entry;

  return <section className="min-w-0">
    <OpenApp instanceId={instanceId} apps={apps}>
      <h2 className="text-[15px] font-[650] decoration-foreground/35 underline-offset-[3px] group-hover:underline">{title}</h2>
      {value ? <p className="mt-1 text-[23px] leading-8 font-[600] tracking-[-0.025em]">{value}</p> : null}
    </OpenApp>
    {trend?.length ? <Bars trend={trend} /> : null}
    {items?.length ? <ul className="mt-2.5 space-y-2.5">{items.map((item) => <Item key={item.id} item={item} />)}</ul> : null}
    {detail ? <p className="mt-2.5 text-sm text-pretty text-muted-foreground">{detail}</p> : null}
  </section>;
}

function OpenApp({ instanceId, apps, children }: { instanceId: string; apps: Apps; children: ReactNode }) {
  const openWindow = useAppWindow();
  const app = apps.find(instanceId);
  if (!app) return <>{children}</>;

  const open = (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;

    event.preventDefault();
    openWindow(app);
  };

  return <a href={mainHref(instanceId)} onClick={open} className="group block rounded-md">{children}</a>;
}

/** The last bar is today. A day without anything keeps a dot, so the days stay countable. */
function Bars({ trend }: { trend: NonNullable<HomeOverviewEntry["trend"]> }) {
  const top = Math.max(...trend.map(({ value }) => value));

  return <ol className="mt-3 flex h-12 items-end gap-[3px]">
    {trend.map(({ label, value, text }, index) => <li key={label} title={text} className="flex h-full min-w-0 flex-1 items-end">
      <span className="sr-only">{text}</span>
      <i
        aria-hidden="true"
        style={{ height: top ? `max(3px, ${value / top * 100}%)` : 3 }}
        className={cn("w-full rounded-[3px]", !value ? "bg-foreground/12" : index === trend.length - 1 ? "bg-primary" : "bg-primary/45")}
      />
    </li>)}
  </ol>;
}

function Item({ item: { title, detail, status, at, url } }: { item: NonNullable<HomeOverviewEntry["items"]>[number] }) {
  const words = [detail, at ? formatAgo(at) : undefined].filter(Boolean).join(", ");
  const content = <>
    <i aria-hidden="true" className={cn("mt-[7px] size-2 shrink-0 rounded-full", status === "attention" ? "bg-destructive" : status === "ok" ? "bg-success" : "bg-foreground/25")} />
    <span className="min-w-0">
      <span className="block truncate text-[15px] leading-[1.4] font-[550] decoration-foreground/35 underline-offset-[3px] group-hover:underline">{title}</span>
      {words ? <span className={cn("block truncate text-sm", status === "attention" ? "text-destructive" : "text-muted-foreground")}>{words}</span> : null}
    </span>
  </>;

  return <li>{url
    ? <a href={url} target="_blank" rel="noopener noreferrer" className="group flex gap-2.5 rounded-md">{content}</a>
    : <span className="flex gap-2.5">{content}</span>}</li>;
}
