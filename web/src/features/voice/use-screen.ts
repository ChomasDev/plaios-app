import { Cctv } from "lucide-react";
import { useMemo } from "react";

import { camerasHref } from "../../app/routes.js";
import type { App } from "../apps/apps-model.js";
import { hasRoom, useAppWindow } from "../apps/use-app-window.js";
import { useWindows } from "../windows/windows.js";
import { targetsFor, type Target } from "./commands.js";

/** The windows a voice can open over the page, and the one in front. */
export function useScreen(apps: readonly App[]) {
  const windows = useWindows();
  const openApp = useAppWindow();
  const targets = useMemo(() => targetsFor(apps), [apps]);
  const front = targets.find(({ id }) => id === windows.ids.at(-1));

  const open = (target: Target, about = "", expanded?: boolean): boolean => {
    if (!target.available) return false;

    const { id, kind, app, title } = target;
    if (kind === "app") openApp(app, { expanded });
    else windows.open({ id, title, icon: Cctv, url: `/?frame${camerasHref(app.component.instanceId, about)}` }, { expanded: expanded ?? (hasRoom() ? undefined : true) });

    return true;
  };

  return { targets, front, open, close: windows.close };
}

export type Screen = ReturnType<typeof useScreen>;
