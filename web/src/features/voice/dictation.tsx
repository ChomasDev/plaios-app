import { Button } from "@plaios/microfrontend";
import { useState, type ReactNode } from "react";

import { componentHref } from "../../app/routes.js";
import type { RuntimeComponentDto } from "../../shared/types.js";
import { CallCard } from "./call-card.js";
import { commandFor, type Target } from "./commands.js";
import { useDictation } from "./use-dictation.js";
import type { Screen } from "./use-screen.js";

type Outcome =
  | { type: "said"; text: string }
  | { type: "off"; target: Target }
  | { type: "choose"; targets: Target[]; about: string; expanded?: boolean };

/** Without a voice model: you say one thing, PLAIOS opens it or gives it to an agent, and the answer is on the page. */
export function Dictation({ live, screen, onAsk }: { live?: RuntimeComponentDto; screen: Screen; onAsk(text: string): void }) {
  const [outcome, setOutcome] = useState<Outcome>();

  const open = (target: Target, about: string, expanded?: boolean) => {
    setOutcome(screen.open(target, about, expanded) ? { type: "said", text: `Ho aperto ${target.title}.` } : { type: "off", target });
  };

  const onSentence = (text: string) => {
    const { front, targets } = screen;
    const command = commandFor(text, targets, front);

    if (command.type === "ask") {
      onAsk(text);
      return setOutcome({ type: "said", text: "Ci pensa un agente. La risposta compare nella pagina." });
    }
    if (command.type === "resize") return open(front!, "", command.expanded);
    if (command.type === "close") {
      screen.close();
      return setOutcome({ type: "said", text: front ? "Chiuso." : "Non ci sono finestre aperte." });
    }

    const { choices, about, expanded } = command;
    if (choices.length > 1) setOutcome({ type: "choose", targets: choices, about, expanded });
    else open(choices[0]!, about, expanded);
  };

  const { isSupported, isListening, words, error, start, stop } = useDictation(onSentence);
  const onTalk = () => {
    setOutcome(undefined);
    void start();
  };

  return <CallCard
    mood={isListening ? "Ti ascolto" : "Dimmi cosa serve"}
    isActive={isListening}
    action={isSupported ? <Button variant={isListening ? "outline" : "default"} onClick={isListening ? stop : onTalk}>{isListening ? "Basta" : "Parla"}</Button> : null}
  >
    {words ? <p className="text-pretty text-muted-foreground">{words}</p> : null}
    {isListening || !outcome ? null : <Answer outcome={outcome} onPick={(target) => open(target, outcome.type === "choose" ? outcome.about : "")} />}
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    {words || outcome || error ? null : <Note isSupported={isSupported} live={live} />}
  </CallCard>;
}

function Answer({ outcome, onPick }: { outcome: Outcome; onPick(target: Target): void }): ReactNode {
  if (outcome.type === "said") return <p>{outcome.text}</p>;
  if (outcome.type === "off") return <p>{outcome.target.title} non è attiva. <a href={componentHref(outcome.target.app.component.instanceId)} className="font-[550] text-primary hover:underline">Controlla</a></p>;

  return <>
    <p>Quale vuoi aprire?</p>
    <div className="flex flex-wrap gap-1.5">
      {outcome.targets.map((target) => <Button key={target.id} variant="outline" size="sm" onClick={() => onPick(target)}>{target.title}</Button>)}
    </div>
  </>;
}

function Note({ isSupported, live }: { isSupported: boolean; live?: RuntimeComponentDto }) {
  return <p className="text-sm text-muted-foreground">
    {isSupported ? "Scrive il browser, che può usare un servizio in rete. " : "Questo browser non sa ascoltare. "}
    Per una conversazione vera {live ? <>finisci di <a href={componentHref(live.instanceId)} className="font-[550] text-primary hover:underline">configurare la voce</a></> : <>aggiungi <a href="#package/%40plaios%2Fvoice-live" className="font-[550] text-primary hover:underline">Voce dal vivo</a></>}.
  </p>;
}
