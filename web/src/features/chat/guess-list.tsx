import { cn } from "@plaios/microfrontend";
import { Clock, History, LayoutGrid, X, type LucideIcon } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";

import { Avatar } from "../../shared/ui/avatar.js";
import { plain, type Guess, type GuessKind } from "./predictor.js";

const ICONS: Record<Exclude<GuessKind, "agent">, LucideIcon> = { due: Clock, asked: History, app: LayoutGrid };

export function GuessList({ id, rows, typed, pickedIndex, onPick, onForget }: {
  id: string;
  rows: readonly Guess[];
  typed: string;
  pickedIndex?: number;
  onPick(guess: Guess): void;
  onForget(guess: Guess): void;
}) {
  return <ul id={id} role="listbox" aria-label="Suggerimenti" className="border-b px-[7px] pt-[7px] pb-[5px]">
    {rows.map((guess, index) => <li
      key={`${guess.kind}:${guess.text}`}
      id={`${id}-${index}`}
      role="option"
      aria-selected={index === pickedIndex}
      // The field keeps the focus, so the list does not close under the pointer.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => onPick(guess)}
      className="group/guess flex cursor-pointer items-center gap-3 rounded-[14px] py-2 pr-1 pl-[11px] transition-colors hover:bg-foreground/5 aria-selected:bg-foreground/[.09]"
    >
      <span className="grid size-[26px] shrink-0 place-items-center text-muted-foreground"><Mark guess={guess} /></span>
      <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 sm:flex-nowrap">
        <span className="max-w-full min-w-0 flex-1 truncate max-sm:basis-full"><Rest text={guess.text} typed={typed} /></span>
        <span className="shrink-0 text-[13.5px] text-muted-foreground">{guess.why}</span>
      </span>
      {guess.kind === "due" || guess.kind === "asked"
        ? <Forget text={guess.text} onClick={() => onForget(guess)} />
        : <span className="w-[34px]" />}
    </li>)}
  </ul>;
}

function Mark({ guess }: { guess: Guess }): ReactNode {
  if (guess.kind === "agent") return <Avatar name={guess.text.replace(/^Apri /, "")} size={24} />;

  const Icon = ICONS[guess.kind];

  return <Icon className="size-[18px]" />;
}

/** The words still to type stand out, not the ones already there. */
function Rest({ text, typed }: { text: string; typed: string }) {
  const start = typed.trim();
  if (!start || !plain(text).startsWith(plain(start))) return text;

  return <>{text.slice(0, start.length)}<b className="font-[650]">{text.slice(start.length)}</b></>;
}

function Forget({ text, onClick }: { text: string; onClick(): void }) {
  return <button
    type="button"
    tabIndex={-1}
    title="Non suggerire più"
    aria-label={`Non suggerire più: ${text}`}
    onClick={(event: MouseEvent) => {
      event.stopPropagation();
      onClick();
    }}
    className={cn("grid size-[34px] shrink-0 place-items-center rounded-[10px] text-muted-foreground opacity-0 transition-opacity hover:bg-foreground/10 hover:text-foreground group-hover/guess:opacity-100 group-aria-selected/guess:opacity-100 pointer-coarse:opacity-100")}
  ><X className="size-[15px]" /></button>;
}
