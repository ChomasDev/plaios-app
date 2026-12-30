import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";

import { AppBody } from "../features/apps/app-page.js";
import { Cameras } from "../features/cameras/cameras.js";
import { AnswerTheme } from "../features/chat/openui/answer-theme.js";
import { useConversations } from "../features/conversations/use-conversations.js";
import { WindowsProvider } from "../features/windows/windows.js";
import { requestJson, useRuntime } from "../shared/api.js";
import type { RuntimeComponentDto } from "../shared/types.js";
import { EmptyState } from "../shared/ui/empty-state.js";
import { EMBEDDED, EmbeddedChat } from "./embed.js";
import { camerasHref, mainHref, useRoute, type Route } from "./routes.js";
import { Shell } from "./shell.js";
import { useTheme, type Theme } from "./use-theme.js";

/** `?frame`: one app inside a PLAIOS window, which already has its title and its close button. */
const FRAMED = new URLSearchParams(location.search).has("frame");

export function App() {
  const route = useRoute();
  const theme = useTheme();
  if (route.selectedId && !EMBEDDED) {
    if (route.view === "plugin") return <Standalone id={route.selectedId} />;
    if (route.view === "cameras") return <CamerasPage id={route.selectedId} about={route.query ?? ""} />;
  }

  return <AnswerTheme isDark={theme.dark}><ControlPlane route={route} theme={theme} /></AnswerTheme>;
}

/** Only this component, even on a port that serves nothing else. */
function useDescriptor(id: string) {
  return useQuery({
    queryKey: ["runtime", id],
    queryFn: ({ signal }) => requestJson<RuntimeComponentDto>(`/api/components/${encodeURIComponent(id)}/descriptor`, { signal }),
    refetchInterval: 30_000,
    retry: 1,
  });
}

function CamerasPage({ id, about }: { id: string; about: string }) {
  const component = useDescriptor(id);

  return <main className="h-svh">
    {component.data ? <Cameras component={component.data} filter={about} onFilter={(next) => { location.hash = camerasHref(id, next); }} />
      : component.isError ? <Unavailable /> : <Starting />}
  </main>;
}

/** One app alone on the page: on its own port, in a window, or in a browser tab. */
function Standalone({ id }: { id: string }) {
  const component = useDescriptor(id);
  const name = component.data?.title;
  useEffect(() => { if (name) document.title = name; }, [name]);

  return <main className={FRAMED ? "framed" : undefined}>
    <div className="mx-auto w-full max-w-5xl px-4 py-4 sm:px-6">
      {FRAMED ? null : <a target="_blank" rel="noopener noreferrer" href={mainHref(id)} className="text-sm font-medium text-muted-foreground hover:text-foreground">Apri in PLAIOS</a>}
      {component.data ? <AppBody component={component.data} />
        : component.isError ? <Unavailable /> : <Starting />}
    </div>
  </main>;
}

function Unavailable() {
  return <p role="alert" className="p-10">Questa app non è disponibile. Controlla la sua configurazione in PLAIOS.</p>;
}

function ControlPlane({ route, theme }: { route: Route; theme: Theme }) {
  const runtime = useRuntime();
  const conversations = useConversations();

  if (runtime.data && EMBEDDED) {
    return <WindowsProvider><div className="flex h-svh flex-col"><EmbeddedChat components={runtime.data.components} conversations={conversations} /></div></WindowsProvider>;
  }
  if (runtime.data) return <WindowsProvider><Shell route={route} components={runtime.data.components} conversations={conversations} theme={theme} /></WindowsProvider>;
  if (runtime.isError) return <div className="mx-auto w-full max-w-xl p-10"><EmptyState title="PLAIOS non risponde" hint={runtime.error.message} /></div>;

  return <Starting />;
}

function Starting() {
  return <p role="status" className="animate-pulse p-10 text-center text-muted-foreground">Si avvia…</p>;
}
