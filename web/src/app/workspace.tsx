import { AnimatePresence, motion } from "framer-motion";
import { useRef } from "react";

import { EASE_OUT } from "../shared/motion.js";
import type { RuntimeComponentDto } from "../shared/types.js";
import { MainView } from "../features/main/main-view.js";
import { CanvasView } from "../features/canvas/canvas-view.js";
import { ChatView } from "../features/chat/chat-view.js";
import { HistoryView } from "../features/conversations/history-view.js";
import type { Conversations } from "../features/conversations/use-conversations.js";
import { ManageView } from "./manage-view.js";
import { mainHref, navigate, paneOf, type Pane, type Route, type View } from "./routes.js";
import { Backdrop, Sheet } from "./sheet.js";
import { usePaneGestures } from "./use-pane-gestures.js";

/** Main mounts just the chosen surface. Keep chat streams alive after the first visit. */
export function Workspace({ route, components, conversations, theme }: {
  route: Route;
  components: RuntimeComponentDto[];
  conversations: Conversations;
  theme: { dark: boolean; setDark(next: boolean): void };
}) {
  const mainRef = useRef<HTMLElement>(null);
  const lastManage = useRef<View>("components");
  const selected = useRef<string | undefined>(undefined);
  const base = useRef<View>("main");
  const chatMounted = useRef(false);
  const pane = paneOf(route.view);
  if (pane === "manage") lastManage.current = route.view;
  if (route.view === "main") selected.current = route.selectedId;
  if (route.view === "canvas" || route.view === "chat" || route.view === "main") base.current = route.view;
  if (route.view === "canvas" || route.view === "chat") chatMounted.current = true;
  const closeSheet = () => {
    if (base.current === "main" && selected.current) location.hash = mainHref(selected.current);
    else navigate(base.current);
  };

  const goTo = (next: Pane) => {
    // From a package or component page, swiping back (or Escape) returns to its list before closing the sheet.
    const parent = route.packageName ? "store" : route.selectedId ? "components" : undefined;
    if (pane === "manage" && next !== "manage" && parent) return navigate(parent);
    if (next === "chat") return closeSheet();
    navigate(next === "manage" ? lastManage.current : next);
  };
  usePaneGestures(mainRef, pane, goTo);

  return <main ref={mainRef} className="relative min-h-0 flex-1 overflow-hidden">
    {chatMounted.current ? <div className="h-full" inert={route.view !== "chat"} hidden={base.current === "main"}>
      <ChatView components={route.view === "chat" ? components : []} conversations={conversations} />
    </div> : null}
    {base.current === "main" ? <div className="absolute inset-0" inert={pane !== "chat"}>
      <MainView components={components} selectedId={selected.current} theme={theme} />
    </div> : null}
    <AnimatePresence>
      {base.current === "canvas" ? <motion.div key="canvas" className="absolute inset-0" initial={{ opacity: 0, scale: 1.02 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 1.02 }} transition={{ duration: 0.35, ease: EASE_OUT }}><CanvasView components={components} /></motion.div> : null}
    </AnimatePresence>
    <AnimatePresence>
      {pane !== "chat" ? <Backdrop key="backdrop" onClose={closeSheet} /> : null}
      {pane === "history" ? <Sheet key="history" side="left" label="Conversations"><HistoryView conversations={conversations} /></Sheet> : null}
      {pane === "manage" ? <Sheet key="manage" side="right" label="Manage"><ManageView route={route} components={components} /></Sheet> : null}
    </AnimatePresence>
  </main>;
}
