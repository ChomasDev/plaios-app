import { useEffect, useRef, type ReactNode } from "react";

import { Avatar } from "../../shared/ui/avatar.js";

const FRAME_MS = 60;

/** Who is on the other side, what they are doing and the last things said. The picture swells with the voice. */
export function CallCard({ mood, isActive, level, action, children }: {
  mood: string;
  isActive: boolean;
  /** How loud the voice is now, from 0 to 1. Read many times a second, so it never renders. */
  level?(): number;
  action?: ReactNode;
  children?: ReactNode;
}) {
  const face = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!level) return;

    const timer = setInterval(() => face.current?.style.setProperty("--level", level().toFixed(3)), FRAME_MS);
    return () => clearInterval(timer);
  }, [level]);

  return <div className="flex min-h-0 flex-1 flex-col px-4 pt-2.5 pb-4">
    <div className="flex items-center gap-3.5">
      <span ref={face} className="call-face"><Avatar name="PLAIOS" face={isActive ? "work" : "rest"} size={46} /></span>
      <p role="status" className="min-w-0 flex-1 font-semibold">{mood}</p>
      {action}
    </div>
    {/* Reversed, so it stays on the last words. */}
    {children ? <div className="mt-3.5 flex min-h-0 flex-col-reverse overflow-y-auto [scrollbar-width:thin]"><div className="space-y-1.5">{children}</div></div> : null}
  </div>;
}
