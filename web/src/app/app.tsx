import { lazy, Suspense } from "react";
import { motion } from "framer-motion";
import { useQuery } from "@tanstack/react-query";

import { PanelBody } from "../features/main/main-view.js";
import { Surface } from "../features/surface/surface.js";
import type { RuntimeComponentDto } from "../shared/types.js";

import { requestJson, useRuntime } from "../shared/api.js";
import { EmptyState } from "../shared/ui/empty-state.js";
import { UnpluggedScene } from "../shared/ui/illustrations.js";
import { EMBEDDED, EmbeddedChat } from "./embed.js";
import { AppHeader } from "./header.js";
import { mainHref, useRoute, type Route } from "./routes.js";
import { useTheme } from "./use-theme.js";
import { Workspace } from "./workspace.js";
import { useConversations, type Conversations } from "../features/conversations/use-conversations.js";

const VoiceView = lazy(() => import("../features/voice/voice-view.js"));

export function App() {
  const route = useRoute();
  const voiceFrame = window.self !== window.top && route.view === "plugin" && new URLSearchParams(location.search).has("voceFrame");
  const theme = useTheme(!EMBEDDED && (route.view === "voce" || voiceFrame));
  if (route.view === "plugin" && route.selectedId && !EMBEDDED) return <Standalone id={route.selectedId} voiceFrame={voiceFrame} />;

  return <ControlPlane route={route} theme={theme} />;
}

function Standalone({ id, voiceFrame }: { id: string; voiceFrame: boolean }) {
  const component = useQuery({
    queryKey: ["runtime", id],
    queryFn: ({ signal }) => requestJson<RuntimeComponentDto>(
      "/api/components/" + encodeURIComponent(id) + "/descriptor", { signal },
    ),
    refetchInterval: 30_000,
    retry: 1,
  });

  // A window opened by Voce already has its own title, navigation and close button.
  if (voiceFrame) {
    const item = component.data;
    return <main className="plugin-window voice-plugin">
      {component.isPending ? <Booting /> : item?.enabled && !item.runtimeError && item.web
        ? <Surface key={id} component={item} />
        : <p role="alert">Plugin non disponibile. Controlla la configurazione in Main.</p>}
    </main>;
  }

  return <main className="plugin-window">
    <div>
      <a target="_blank" rel="noopener noreferrer" href={mainHref(id)}>Apri in Main ↗</a>
      {component.data ? <PanelBody component={component.data} />
        : component.isError ? <p role="alert">Plugin non disponibile.</p> : <Booting />}
    </div>
  </main>;
}

function ControlPlane({ route, theme }: { route: Route; theme: ReturnType<typeof useTheme> }) {
  const runtime = useRuntime();
  // Lifted here so the header's history button can show what is running or waiting.
  const conversations = useConversations();
  return <div className="relative flex h-svh flex-col overflow-hidden">
    {EMBEDDED || route.view === "main" || route.view === "voce" ? null : <AppHeader route={route} components={runtime.data?.components} theme={theme} conversations={conversations} />}
    <AppBody route={route} runtime={runtime} conversations={conversations} theme={theme} />
  </div>;
}

function AppBody({ route, runtime, conversations, theme }: { route: Route; runtime: ReturnType<typeof useRuntime>; conversations: Conversations; theme: ReturnType<typeof useTheme> }) {
  if (runtime.data && EMBEDDED) return <EmbeddedChat components={runtime.data.components} conversations={conversations} />;
  if (runtime.data && route.view === "voce") return <Suspense fallback={<Booting />}>
    <VoiceView components={runtime.data.components} conversations={conversations} />
  </Suspense>;
  if (runtime.data) return <Workspace route={route} components={runtime.data.components} conversations={conversations} theme={theme} />;
  if (runtime.isError) return <div className="mx-auto w-full max-w-xl p-10"><EmptyState art={<UnpluggedScene />} title="PLAIOS is not answering" hint={runtime.error.message} /></div>;
  return <Booting />;
}

function Booting() {
  return <motion.p
    initial={{ opacity: 0 }}
    animate={{ opacity: [0.4, 1, 0.4] }}
    transition={{ duration: 1.6, repeat: Number.POSITIVE_INFINITY, delay: 0.3 }}
    className="p-10 text-center text-sm text-muted-foreground"
  >Starting…</motion.p>;
}
