import { cn } from "@plaios/microfrontend";
import { useId, type CSSProperties } from "react";

import { marbleOf } from "./marble.js";

/** At rest it is a still circle; at work its colours flow; a dot says that it waits or that it failed. */
export type Face = "work" | "wait" | "fail" | "rest";

const LOOP_S = 60;
/** The host may cut a long title: the picture reads only the part both ends have. */
const SEED_LENGTH = 60;

/** An agent's profile picture. Decorative: its name is always written next to it. */
export function Avatar({ name, face = "rest", size, className }: {
  name: string;
  face?: Face;
  size: number;
  className?: string;
}) {
  const blur = useId();
  const { background, shapes: [first, second] } = marbleOf(seedOf(name));
  // A shared clock keeps a picture in step with itself when a list draws it again.
  const style = { "--s": `${size}px`, "--t": `-${(Date.now() / 1000 % LOOP_S).toFixed(2)}s` } as CSSProperties;

  return <span className={cn("face", className)} data-state={face} aria-hidden="true" style={style}>
    <span>
      <svg viewBox="0 0 80 80" fill="none">
        <rect width="80" height="80" fill={background} />
        <g className="m1"><path filter={`url(#${blur})`} fill={first.color} transform={first.transform} d="M32.414 59.35L50.376 70.5H72.5v-71H33.728L26.5 13.381l19.057 27.08L32.414 59.35z" /></g>
        <g className="m2" style={{ mixBlendMode: "overlay" }}><path filter={`url(#${blur})`} fill={second.color} transform={second.transform} d="M22.216 24L0 46.75l14.108 38.129L78 86l-3.081-59.276-22.378 4.005 12.972 20.186-23.35 27.395L22.215 24z" /></g>
        <filter id={blur} filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB"><feGaussianBlur stdDeviation="7" /></filter>
      </svg>
    </span>
  </span>;
}

function seedOf(name: string): string {
  return name.replace(/\s+/g, " ").trim().slice(0, SEED_LENGTH);
}
