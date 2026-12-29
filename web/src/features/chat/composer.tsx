import { cn } from "@plaios/microfrontend";
import { ArrowUp, LoaderCircle, Paperclip, Upload } from "lucide-react";
import { useEffect, useId, useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent } from "react";

import type { ChatAttachmentDto } from "../../shared/types.js";
import { Avatar, type Face } from "../../shared/ui/avatar.js";
import { PendingFiles } from "./attachments.js";
import { GuessList } from "./guess-list.js";
import type { Guess } from "./predictor.js";
import { useAttachments } from "./use-attachments.js";
import { useGuessList } from "./use-guess-list.js";
import type { Predictions } from "./use-predictions.js";

export interface ComposerProps {
  placeholder: string;
  /** Who receives the message. Without it the picture shows the agent that the words will become. */
  recipient?: { name: string; face: Face };
  busy: boolean;
  autoFocus?: boolean;
  predictions?: Predictions;
  /** Words put in the field from elsewhere, for the owner to change or send. */
  offer?: { text: string };
  onSend(text: string, attachments: ChatAttachmentDto[]): void;
  onOpen?(guess: Guess): void;
}

const NONE: Predictions = { guesses: [], words: [], forget: () => undefined };

/** The one input: it completes what is being written, and grows upwards with its suggestions. */
export function Composer({ placeholder, recipient, busy, autoFocus, predictions = NONE, offer, onSend, onOpen }: ComposerProps) {
  const [draft, setDraft] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const listId = useId();
  const files = useAttachments();
  // Next to a running conversation the habits of the moment would be out of place: only what is being typed counts.
  const list = useGuessList(draft, setDraft, predictions, { atStart: !recipient });
  const text = draft.trim();
  const isBlocked = busy || files.isUploading || files.issue !== undefined || (!text && !files.ready.length);

  useEffect(() => {
    if (!offer) return;

    setDraft(offer.text);
    field.current?.focus();
  }, [offer]);

  const send = (message: string) => {
    if (busy || files.isUploading || files.issue) return;

    onSend(message, files.ready);
    list.reset();
    files.clear();
  };

  const pick = (guess: Guess) => {
    if (guess.kind !== "app" && guess.kind !== "agent") return send(guess.text);

    list.reset();
    onOpen?.(guess);
  };

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    const chosen = list.chosen();
    if (chosen) return pick(chosen);
    if (!isBlocked) send(text);
    else if (!text) field.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;

    const { key, shiftKey } = event;
    const atEnd = event.currentTarget.selectionStart === draft.length;
    const isLine = !draft.includes("\n");
    const handled = key === "Enter" && !shiftKey ? (submit(), true)
      : (key === "Tab" && !shiftKey) || (key === "ArrowRight" && atEnd && draft !== "") ? list.accept()
      : key === "ArrowDown" && isLine && list.rows.length ? (list.move(1), true)
      : key === "ArrowUp" && isLine && list.rows.length ? (list.move(-1), true)
      : key === "Escape" && list.isOpen ? (list.close(), true)
      : false;
    if (handled) event.preventDefault();
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    if (!event.clipboardData.files.length) return;

    event.preventDefault();
    files.add(event.clipboardData.files);
  };

  return <form onSubmit={submit} className="composer pointer-events-auto relative w-full rounded-[22px] border bg-popover text-popover-foreground">
    {files.dragging ? <DropHint /> : null}
    {list.isOpen ? <GuessList id={listId} rows={list.rows} typed={list.typed} pickedIndex={list.pickedIndex} onPick={pick} onForget={predictions.forget} /> : null}
    {files.issue ? <p role="alert" className="px-5 pt-3 text-sm text-destructive">{files.issue}</p> : null}
    <div className="px-3"><PendingFiles files={files.files} onRemove={files.remove} /></div>
    <div className="flex items-end gap-1.5 p-2.5 pl-3">
      <span className="mr-1.5 flex h-[38px] shrink-0 items-center"><Portrait text={list.typed} recipient={recipient} /></span>
      <div className="relative grid max-h-48 min-w-0 flex-1 overflow-y-auto py-[7px] text-base leading-6 *:[grid-area:1/1]">
        {/* The grey text sits in the same cell: it also gives the field its height, line after line. */}
        <span aria-hidden="true" className={cn("overflow-hidden text-foreground/50", draft ? "break-words whitespace-pre-wrap" : "truncate")}>
          <span className="invisible">{draft}</span>{list.ghost}{"​"}
        </span>
        <textarea
          ref={field}
          autoFocus={autoFocus}
          rows={1}
          value={draft}
          placeholder={list.ghost ? "" : placeholder}
          aria-label={placeholder}
          role="combobox"
          aria-expanded={list.isOpen}
          aria-controls={listId}
          aria-autocomplete="both"
          aria-activedescendant={list.pickedIndex === undefined ? undefined : `${listId}-${list.pickedIndex}`}
          onChange={(event) => list.change(event.target.value)}
          onFocus={list.open}
          onBlur={list.close}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          className="block resize-none overflow-hidden bg-transparent break-words outline-none placeholder:text-muted-foreground"
        />
      </div>
      {list.ghost ? <button
        type="button"
        tabIndex={-1}
        aria-label="Completa con il suggerimento"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => { list.accept(); field.current?.focus(); }}
        className="my-1.5 h-[26px] shrink-0 rounded-[7px] border border-b-2 border-foreground/20 px-2 text-[12.5px] font-[550] text-muted-foreground transition-colors hover:text-foreground max-sm:hidden"
      >Tab</button> : null}
      <input ref={picker} type="file" multiple hidden onChange={(event) => { if (event.target.files) files.add(event.target.files); event.target.value = ""; }} />
      <button
        type="button"
        onClick={() => picker.current?.click()}
        title="Allega file o immagini. Puoi anche incollarli o trascinarli qui"
        aria-label="Allega file"
        className="grid size-[38px] shrink-0 place-items-center rounded-xl text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground"
      ><Paperclip className="size-[18px]" /></button>
      <button
        disabled={isBlocked && list.pickedIndex === undefined}
        aria-label={busy ? "Sta rispondendo" : "Invia"}
        className="grid size-[38px] shrink-0 place-items-center rounded-[13px] bg-primary text-primary-foreground transition-[background-color,opacity] hover:bg-primary-hover disabled:opacity-40"
      >{busy || files.isUploading ? <LoaderCircle className="size-[19px] animate-spin" /> : <ArrowUp className="size-[19px]" />}</button>
    </div>
  </form>;
}

const PORTRAIT_MS = 460;

/** The picture of the words so far: each new one melts in over the one before. */
function Portrait({ text, recipient }: { text: string; recipient: ComposerProps["recipient"] }) {
  const name = recipient?.name ?? text.trim();
  const [layers, setLayers] = useState<string[]>([name]);

  useEffect(() => {
    setLayers((current) => current.at(-1) === name ? current : [...current.slice(-1), name]);
    const timer = setTimeout(() => setLayers([name]), PORTRAIT_MS);

    return () => clearTimeout(timer);
  }, [name]);

  return <span className="grid *:[grid-area:1/1]">
    {layers.map((layer, index) => layer
      ? <Avatar key={layer} name={layer} face={recipient?.face} size={36} className={cn(index > 0 && "face-in")} />
      : <span key="" className={cn("block size-9 rounded-full border-[1.5px] border-dashed border-foreground/30", index === 0 && layers.length > 1 && "opacity-0")} />)}
  </span>;
}

function DropHint() {
  return <div className="pointer-events-none fixed inset-0 z-[80] grid place-items-center bg-background/85 p-6 backdrop-blur-sm">
    <div className="flex flex-col items-center gap-3 text-center">
      <Upload className="size-6 text-primary" />
      <p className="font-semibold">Rilascia i file per allegarli</p>
      <p className="max-w-sm text-sm text-muted-foreground">Fino a 10 file, 25 MB per file e 50 MB in totale. Il modello riceve immagini e testi brevi.</p>
    </div>
  </div>;
}
