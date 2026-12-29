import { MessageCircle } from "lucide-react";

import type { WindowPage } from "../windows/windows.js";

/** One conversation in a window of its own, with its own input. */
export function chatWindow(id: string, title: string): WindowPage {
  return {
    id: `chat-${id}`,
    title: title.length > 60 ? `${title.slice(0, 59)}…` : title,
    icon: MessageCircle,
    url: `/?embed&conversation=${encodeURIComponent(id)}`,
    size: { width: 440, height: 620 },
  };
}
