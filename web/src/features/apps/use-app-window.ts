import { useCallback } from "react";

import { mainHref, standaloneHref } from "../../app/routes.js";
import { panelIcon } from "../../shared/kind-icons.js";
import { useWindows } from "../windows/windows.js";
import type { App } from "./apps-model.js";

/** A window needs room and a pointer. On a phone the app takes the whole page instead. */
export const hasRoom = () => matchMedia("(min-width: 700px)").matches;

/** Opens an app over the current page, still running underneath. */
export function useAppWindow() {
  const { open } = useWindows();

  return useCallback(({ component, title, icon }: App, { page, ...options }: { expanded?: boolean; page?: string } = {}) => {
    if (!hasRoom()) {
      location.hash = mainHref(component.instanceId, page);
      return;
    }

    open({
      id: component.instanceId,
      title,
      icon: panelIcon(component.kind, icon),
      url: `/?frame${standaloneHref(component.instanceId, page)}`,
    }, options);
  }, [open]);
}
