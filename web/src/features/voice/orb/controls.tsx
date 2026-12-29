import { ArrowUp, CirclePlay, Compass, LayoutGrid, Maximize2, Mic, Minimize2, Square, X, type LucideIcon } from "lucide-react";
import type { ReactNode, RefObject } from "react";

import { Blob } from "./blob.js";
import type { useVoice } from "./voice.js";

type Voice = ReturnType<typeof useVoice>;

export function Mark() {
  return (
    <h1 className="brand" aria-label="plaios">
      <svg viewBox="0 0 40 40" fill="none" stroke="currentColor" strokeLinecap="round" aria-hidden="true">
        <path d="M8.2 31.7 14.5 13c1.9-5.8 7.7-8.6 13-6.3 5.2 2.2 6.7 8.5 3.2 13.3-2.8 3.9-7.5 5.6-12.6 5.3" strokeWidth="4.3" />
        <path d="M8.5 16.4C2.2 21.3 1 25 3.6 26.1c3.9 1.6 14.3-2.3 23.1-9.4C34.1 10.8 37.2 6 35 4.9c-.8-.4-2.4-.3-4.9.4" strokeWidth="2.25" />
        <circle cx="18.8" cy="33" r="2.4" stroke="none" fill="currentColor" />
      </svg>
      <span>plaios</span>
    </h1>
  );
}

function VoiceWave() {
  return (
    <svg viewBox="0 0 26 26" className="wave" aria-hidden="true">
      <path d="M3 11v4m5-9v14m5-17v20m5-15v10m5-8v6" strokeWidth="2.4" />
    </svg>
  );
}

function VoiceChoice({ voice, example }: {
  voice: Voice;
  example?: string;
}) {
  const hint = !example
    ? "Il microfono non è disponibile. Puoi usare la tastiera o la sua dettatura."
    : voice.isEmbedded
    ? "Apri il file nel browser per usare il microfono. Qui puoi provare un esempio."
    : "Il microfono non è disponibile qui. Puoi provare un esempio o usare la tastiera.";
  const notice = !voice.canDictate
    ? "Il blob si muove al ritmo della voce. Qui la dettatura non è disponibile."
    : voice.local
      ? "Il blob segue la tua voce. La dettatura avviene su questo dispositivo."
      : "Per trascrivere, il browser può inviare la voce al suo servizio. In modalità Solo blob l’audio resta qui.";
  const error = voice.mode === "error";

  return (
    <section className="float glass permission">
      <Mic />
      <h2>{error ? "Voce in pausa" : "Parla con PLAIOS"}</h2>
      <p>{error ? voice.error : voice.supported ? notice : hint}</p>
      {voice.supported && (
        <div className="micOptions">
          {voice.canDictate && (
            <button className="primary" onClick={() => voice.start(true)}>
              <VoiceWave />{error ? "Riprova" : "Parla e trascrivi"}
            </button>
          )}
          <button className={voice.canDictate ? "secondary" : "primary"} onClick={() => voice.start(false)}>
            Solo blob
          </button>
        </div>
      )}
      {example && <button className="tryVoice" onClick={() => voice.simulate(example)}>
        <CirclePlay />Simula una richiesta
      </button>}
    </section>
  );
}

export function voiceState(voice: Voice) {
  const isPrompt = voice.mode === "choose" || voice.mode === "error";
  const capturing = voice.mode !== "idle" && !isPrompt;
  const status = voice.mode === "example" ? "Esempio vocale" : voice.mode === "starting" ? "Attivo il microfono…"
    : voice.mode === "meter" ? "Seguo la tua voce" : "Ti ascolto";
  return { isPrompt, capturing, status };
}

export function VoiceStage({ voice, field, compact, windowed, example, overlay, onDismissOverlay, children }: {
  voice: Voice;
  field: RefObject<HTMLDivElement | null>;
  compact: boolean;
  windowed: boolean;
  example?: string;
  overlay?: ReactNode;
  onDismissOverlay?: () => void;
  children: ReactNode;
}) {
  const { isPrompt, capturing, status } = voiceState(voice);
  const choice = <VoiceChoice voice={voice} example={example} />;
  return (
    <div className="orbField" ref={field}>
      <canvas aria-hidden="true" className="trails" />
      <div className="departures" aria-hidden="true" inert />
      <div className="core">
        <Blob compact={compact} listening={capturing} audio={voice.audio} onClick={() => {
          if (example && voice.mode === "idle" && !voice.supported) return voice.simulate(example);
          voice.open(true);
        }} />
      </div>

      <div className="stage" aria-live="polite" inert={windowed && (isPrompt || !!overlay)}>
        {compact && (isPrompt && !windowed ? <div className="surface">{choice}</div> : children)}
      </div>

      {(isPrompt || overlay) && windowed && (
        <div className="voiceCover" onClick={event => {
          if (event.target === event.currentTarget) isPrompt ? voice.cancel() : onDismissOverlay?.();
        }}>
          {isPrompt ? choice : overlay}
        </div>
      )}
      {capturing && !windowed && <div className="listening" role="status">{status}</div>}
    </div>
  );
}

export function VoiceComposer({ voice, input, draft, setDraft, onSubmit, onBrowse, active, continuing, busy = false, browseLabel = "Scopri cosa chiedere" }: {
  voice: Voice;
  input: RefObject<HTMLInputElement | null>;
  draft: string;
  setDraft: (value: string) => void;
  onSubmit: () => void;
  onBrowse: () => void;
  active: boolean;
  continuing: boolean;
  busy?: boolean;
  browseLabel?: string;
}) {
  const { capturing, isPrompt } = voiceState(voice);
  function submit() {
    if (capturing) return voice.mode === "example" ? voice.cancel() : voice.finish();
    if (!busy) onSubmit();
  }
  return (
    <div className="composer" role="group" aria-label="Messaggio">
      {capturing ? (
        <span className="speaking"><VoiceWave /></span>
      ) : (
        <button
          type="button"
          className="icon ideas"
          aria-label={browseLabel}
          title={browseLabel}
          aria-pressed={active}
          onClick={onBrowse}
        >
          <Compass />
        </button>
      )}
      <input
        ref={input}
        aria-label="Scrivi a PLAIOS"
        type="text"
        maxLength={250}
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="send"
        readOnly={capturing}
        onChange={event => setDraft(event.currentTarget.value)}
        onKeyDown={event => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            submit();
          }
        }}
        onFocus={() => { if (isPrompt) voice.cancel(); }}
        value={capturing ? voice.words : draft}
        placeholder={voice.mode === "meter" ? "Solo blob · audio locale" : capturing ? "Parla ora…" : continuing ? "Continua a chiedere…" : "Scrivi o parla con me…"}
      />
      {draft.trim().length > 0 || capturing ? (
        <button key={capturing ? "end" : "send"} className="action" type="button" disabled={busy && !capturing} onClick={submit} aria-label={capturing ? "Termina ascolto" : "Invia"}>
          {capturing ? <Square className="stop" /> : <ArrowUp />}
        </button>
      ) : (
        <button key="voice" className="action" type="button" disabled={busy} onClick={() => voice.open()} aria-label="Voce" title="Voce">
          <VoiceWave />
        </button>
      )}
    </div>
  );
}

export function VoiceWindow({ title, icon: Icon, expanded, onExpand, onClose, onGrid, demo, children }: {
  title: string;
  icon: LucideIcon;
  expanded: boolean;
  onExpand: () => void;
  onClose: () => void;
  onGrid?: () => void;
  demo?: boolean;
  children: ReactNode;
}) {
  const Resize = expanded ? Minimize2 : Maximize2;
  const resizeLabel = expanded ? "Riduci finestra" : "Ingrandisci finestra";
  return (
    <section className="float appWindow" data-expanded={expanded} aria-label={title}>
      <div className="windowHeader">
        <Icon className="appSymbol" />
        <h2 title={title}>{title}</h2>
        {demo ? <span className="demoLabel">Demo</span> : <span className="windowSpace" />}
        {onGrid && (
          <button className="icon" title="Torna alla griglia" aria-label="Torna alla griglia" onClick={onGrid}>
            <LayoutGrid />
          </button>
        )}
        <button className="icon" title={resizeLabel} aria-label={resizeLabel}
          onClick={onExpand}>
          <Resize />
        </button>
        {expanded && (
          <button className="icon" aria-label="Chiudi" title="Chiudi" onClick={onClose}><X /></button>
        )}
      </div>
      {children}
    </section>
  );
}
