const RELATIVE = new Intl.RelativeTimeFormat("it", { numeric: "auto" });
const STEPS: Array<[Intl.RelativeTimeFormatUnit, number]> = [["year", 31_536_000], ["month", 2_592_000], ["week", 604_800], ["day", 86_400], ["hour", 3_600], ["minute", 60]];

/** `@plaios/action-ssh` → `action-ssh`. */
export function shortName(name: string): string {
  return name.replace(/^@[^/]+\//, "");
}

/** `@plaios/action-ssh` → `Ssh`, for a package that is not installed and has not told its name yet. */
export function readableName(name: string): string {
  const words = shortName(name).replace(/^action-/, "").replace(/[-_]+/g, " ");

  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** How long ago a version came out: only the largest unit matters. */
export function formatAge(iso?: string): string | undefined {
  const seconds = (Date.parse(iso ?? "") - Date.now()) / 1000;
  if (Number.isNaN(seconds)) return undefined;

  const [unit, size] = STEPS.find(([, step]) => Math.abs(seconds) >= step) ?? [];
  return unit && size ? RELATIVE.format(Math.round(seconds / size), unit) : "adesso";
}
