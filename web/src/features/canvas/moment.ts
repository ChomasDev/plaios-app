import type { CanvasEntry } from "@plaios/core/domain";

export const DAY = 1440;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export interface Moment { minute: number; weekday: number }

export interface DueSuggestion {
  suggestion: CanvasEntry;
  distance: number;
  upcoming: boolean;
  localMinute: number;
}

export function momentOf(date: Date): Moment {
  return { minute: date.getHours() * 60 + date.getMinutes(), weekday: date.getDay() };
}

function clockIn(timeZone?: string): (date: Date) => Moment {
  if (!timeZone) return momentOf;

  const format = new Intl.DateTimeFormat("en-US", {
    timeZone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });

  return (date) => {
    const parts = Object.fromEntries(format.formatToParts(date).map(({ type, value }) => [type, value]));
    return { minute: Number(parts.hour) * 60 + Number(parts.minute), weekday: WEEKDAYS.indexOf(parts.weekday!) };
  };
}

/** Minutes between two times of day, the short way round midnight. */
export function minutesApart(a: number, b: number): number {
  const distance = Math.abs(a - b) % DAY;
  return Math.min(distance, DAY - distance);
}

/** Check both ends of the window so a clock change cannot invent or skip an occurrence. */
export function dueSuggestions(entries: readonly CanvasEntry[], now: Date, window = 180): DueSuggestion[] {
  const clocks = new Map<string | undefined, (date: Date) => Moment>();
  const due: DueSuggestion[] = [];
  const at = (delta: number) => new Date(now.getTime() + delta * 60_000);

  for (const suggestion of entries) {
    const { timezone, minuteOfDay, weekdays } = suggestion;
    let read = clocks.get(timezone);
    if (!read) {
      try {
        read = clockIn(timezone);
        clocks.set(timezone, read);
      } catch {
        // The browser may have older time zone data than the host.
        continue;
      }
    }

    const first = -window + (minuteOfDay - read(at(-window)).minute + DAY) % DAY;
    const last = window - (read(at(window)).minute - minuteOfDay + DAY) % DAY;
    const candidates = [first, last].sort((a, b) => Math.abs(a) - Math.abs(b));
    for (const delta of candidates) {
      if (Math.abs(delta) > window) continue;

      const date = at(delta);
      const slot = read(date);
      if (slot.minute !== minuteOfDay || (weekdays?.length && !weekdays.includes(slot.weekday))) continue;

      due.push({ suggestion, distance: Math.abs(delta), upcoming: delta >= 0, localMinute: momentOf(date).minute });
      break;
    }
  }

  return due.sort((a, b) => a.distance - b.distance);
}

export function clock(minute: number): string {
  const wrapped = ((Math.round(minute) % DAY) + DAY) % DAY;
  return `${String(Math.floor(wrapped / 60)).padStart(2, "0")}:${String(wrapped % 60).padStart(2, "0")}`;
}

export function whenLabel({ distance, upcoming }: DueSuggestion): string {
  if (distance <= 5) return "adesso";
  const amount = distance < 60 ? `${distance} min` : `${Math.round(distance / 6) / 10} h`;
  return upcoming ? `tra ${amount}` : `${amount} fa`;
}

export interface Ambience { greeting: string; sky: [string, string, string]; dark: boolean }

/** The sky behind the canvas follows the hour, like a window. */
export function ambienceAt(minute: number): Ambience {
  const hour = Math.floor((((minute % DAY) + DAY) % DAY) / 60);
  if (hour < 5) return { greeting: "Buonanotte", sky: ["#1b1d3a", "#2c2552", "#3d2f5e"], dark: true };
  if (hour < 9) return { greeting: "Buongiorno", sky: ["#f6d6c8", "#f3c6d9", "#dfe6f2"], dark: false };
  if (hour < 13) return { greeting: "Buongiorno", sky: ["#dfeaf0", "#e6ecef", "#f4f6f7"], dark: false };
  if (hour < 18) return { greeting: "Buon pomeriggio", sky: ["#d7e6ee", "#e4ebe9", "#f1ede4"], dark: false };
  if (hour < 21) return { greeting: "Buonasera", sky: ["#f4c9a8", "#e9b3c6", "#c9b8e6"], dark: false };
  return { greeting: "Buonasera", sky: ["#232444", "#3a2d5c", "#5b3a6e"], dark: true };
}
