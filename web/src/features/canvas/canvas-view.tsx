import type { CanvasDismissal, CanvasEntry, MainEntry } from "@plaios/core/domain";
import { cn } from "@plaios/microfrontend";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { animate, motion, useDragControls, useMotionValue, useSpring, useTransform, type MotionValue } from "framer-motion";
import { ArrowUp, ArrowUpRight, Clock, RotateCcw } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent, type ReactNode, type WheelEvent } from "react";

import { EASE_OUT, SPRING } from "../../shared/motion.js";
import { mainHref } from "../../app/routes.js";
import { postJson, requestJson } from "../../shared/api.js";
import type { ChatTurnDto, ConversationDto, ConversationSummaryDto, RuntimeComponentDto } from "../../shared/types.js";
import { askInChat } from "../chat/ask.js";
import { isOpenUI } from "../chat/assistant-answer.js";
import { GenerativeAnswer } from "../chat/openui/generative-answer.js";
import { Surface } from "../surface/surface.js";
import { PERSPECTIVE, bendAt, columnCount, fitTo, masonry, type Area, type Box, type Placed } from "./layout.js";
import { ambienceAt, clock, dueSuggestions, momentOf, whenLabel, type DueSuggestion } from "./moment.js";
import { canvasWidgets } from "./widgets.js";

interface Card { key: string; node: ReactNode; borderless?: boolean }

const CARD_WIDTH = 380;
const SCENE_WIDTH = 540;
/** Room the greeting and the dock take; cards are fitted into what is left between them. */
const TOP = 104;
const BOTTOM = 132;
const SIDE = 24;
/** How far past the fitted view the wheel may zoom in; it never zooms out past "everything on screen". */
const MAX_ZOOM_IN = 2.5;

/** A room centred on nearby suggestions, with floating scenes, generated answers and linked summaries. */
export function CanvasView({ components }: { components: RuntimeComponentDto[] }) {
  const now = useNow();
  const [scrub, setScrub] = useState<number>();
  const minute = scrub ?? momentOf(now).minute;
  const ambience = ambienceAt(minute);

  const suggestions = useQuery({
    queryKey: ["canvas"],
    queryFn: ({ signal }) => requestJson<CanvasEntry[]>("/api/canvas", { signal }),
    refetchInterval: 60_000,
    retry: 1,
  });
  const main = useQuery({
    queryKey: ["main"],
    queryFn: ({ signal }) => requestJson<MainEntry[]>("/api/main", { signal }),
    refetchInterval: 60_000,
    staleTime: 3_000,
    retry: 1,
  });
  const anchor = new Date(now);
  if (scrub !== undefined) anchor.setHours(Math.floor(scrub / 60), scrub % 60, 0, 0);

  const due = dueSuggestions(suggestions.data ?? [], anchor);
  const answers = useRecentAnswers();
  const visible = new Set(due.map(({ suggestion }) => suggestion.instanceId));
  const { widgets, summaries } = canvasWidgets(components, main.data ?? [], visible);

  const cards: Card[] = [
    ...due.map((item) => ({
      key: JSON.stringify([item.suggestion.instanceId, item.suggestion.id]),
      node: <SuggestionCard due={item} />,
    })),
    ...(due.length ? [] : [{ key: "quiet", node: <QuietCard minute={minute} pending={suggestions.isPending} failed={suggestions.isError} /> }]),
    ...widgets.filter((item) => item.web?.canvas === "scene").map((component) => ({
      key: `scene:${component.instanceId}`, borderless: true, node: <Surface component={component} variant="scene" />,
    })),
    ...answers.map((turn) => ({ key: `answer:${turn.id}`, node: <AnswerCard question={turn.question}><GenerativeAnswer text={turn.answer!} streaming={false} components={components} onAsk={askInChat} /></AnswerCard> })),
    ...widgets.filter((item) => item.web?.canvas === "chat").map((component) => ({
      key: `chat:${component.instanceId}`, node: <Surface component={component} variant="chat" />,
    })),
    ...summaries.map((entry) => ({ key: `summary:${entry.instanceId}`, node: <SummaryCard entry={entry} /> })),
  ];

  const [heights, onHeight] = useHeights();
  const [roomRef, room] = useSize();
  const area = { width: Math.max(1, room.width - SIDE * 2), height: Math.max(1, room.height - TOP - BOTTOM) };
  // Unmeasured cards count as a typical height so the first frame is already close to the final layout.
  const boxes: Box[] = cards.map((card) => ({ width: card.borderless ? SCENE_WIDTH : CARD_WIDTH, height: heights[card.key] ?? 220 }));
  const layout = masonry(boxes, columnCount(boxes.filter((box) => box.height > 0).length, area));
  const fit = fitTo(layout, boxes, area);

  return <Room
    roomRef={roomRef}
    sky={ambience.sky}
    area={area}
    fit={fit}
    resetKey={`${scrub ?? "live"}|${cards.length}`}
    cards={cards.map((card, index) => <CanvasCard key={card.key} id={card.key} spot={layout.placed[index]!} width={boxes[index]!.width} index={index} borderless={card.borderless} onHeight={onHeight}>{card.node}</CanvasCard>)}
    chrome={<>
      <Greeting text={ambience.greeting} minute={minute} dark={ambience.dark} count={due.length} />
      <TimeDock minute={minute} live={scrub === undefined} dark={ambience.dark} onScrub={setScrub} />
    </>}
  />;
}

/** The latest generated (OpenUI) answers from the five most recent written conversations, newest first. */
function useRecentAnswers(): ChatTurnDto[] {
  const query = useQuery({
    queryKey: ["canvas-answers"],
    queryFn: async () => {
      const summaries = await requestJson<ConversationSummaryDto[]>("/api/conversations");
      const recent = summaries.filter(({ channel }) => !channel).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 5);
      const conversations = await Promise.all(recent.map(({ id }) => requestJson<ConversationDto>(`/api/conversations/item?id=${encodeURIComponent(id)}`)));
      return conversations.flatMap((item) => item.turns)
        .filter((turn) => !turn.streaming && turn.answer && isOpenUI(turn.answer))
        .sort((a, b) => b.id - a.id)
        .slice(0, 3);
    },
  });
  return query.data ?? [];
}

function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** Each card's rendered height, reported by the card itself; 0 means it rendered nothing. */
function useHeights(): [Record<string, number>, (key: string, height: number) => void] {
  const [heights, setHeights] = useState<Record<string, number>>({});
  const onHeight = useCallback((key: string, height: number) => {
    setHeights((current) => current[key] === height ? current : { ...current, [key]: height });
  }, []);
  return [heights, onHeight];
}

function useSize(): [(element: HTMLDivElement | null) => void, Area] {
  const [size, setSize] = useState<Area>({ width: 0, height: 0 });
  const observer = useRef<ResizeObserver>(undefined);
  const ref = useCallback((element: HTMLDivElement | null) => {
    observer.current?.disconnect();
    if (!element) return;
    observer.current = new ResizeObserver(([entry]) => setSize({ width: entry!.contentRect.width, height: entry!.contentRect.height }));
    observer.current.observe(element);
  }, []);
  return [ref, size];
}

/** Where the world sits on screen right now, so every card can bend on the globe while it is panned. */
interface Globe { x: MotionValue<number>; y: MotionValue<number>; zoom: MotionValue<number>; offsetX: MotionValue<number>; offsetY: MotionValue<number>; area: Area }
const GlobeContext = createContext<Globe | undefined>(undefined);

interface RoomProps {
  roomRef(element: HTMLDivElement | null): void;
  sky: [string, string, string];
  area: Area;
  fit: ReturnType<typeof fitTo>;
  /** When it changes (another hour, other cards), the view goes back to "everything on screen". */
  resetKey: string;
  /** Placed in the zoomed, panned world. */
  cards: ReactNode;
  /** Fixed on screen above the world: greeting and dock. */
  chrome: ReactNode;
}

/**
 * The stage. Layers, outside in: drag (pan and the lean towards the pointer, in screen pixels), zoom (fit × wheel),
 * then the centring offset, then the cards. Drag reaches until the outermost cards sit at the centre, then springs back.
 */
function Room({ roomRef, sky, area, fit, resetKey, cards, chrome }: RoomProps) {
  const controls = useDragControls();
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const zoom = useMotionValue(fit.zoom);
  const offsetX = useMotionValue(fit.offsetX);
  const offsetY = useMotionValue(fit.offsetY);
  const tiltX = useSpring(0, { stiffness: 90, damping: 20 });
  const tiltY = useSpring(0, { stiffness: 90, damping: 20 });
  const [zoomIn, setZoomIn] = useState(1);

  const recenter = useCallback(() => {
    setZoomIn(1);
    animate(x, 0, SPRING);
    animate(y, 0, SPRING);
  }, [x, y]);
  useEffect(recenter, [resetKey, recenter]);

  const scale = fit.zoom * zoomIn;
  useEffect(() => {
    animate(zoom, scale, SPRING);
    animate(offsetX, fit.offsetX, SPRING);
    animate(offsetY, fit.offsetY, SPRING);
  }, [scale, fit.offsetX, fit.offsetY, zoom, offsetX, offsetY]);

  // Pan far enough to bring any edge card to the centre of the globe, where it sits flat.
  const slackX = (fit.contentWidth * scale) / 2;
  const slackY = (fit.contentHeight * scale) / 2;

  const onPointerDown = (event: PointerEvent) => {
    // Cards keep their clicks, text selection and their own gestures; only empty space moves the world.
    if ((event.target as HTMLElement).closest("[data-card], [data-chrome]")) return;
    controls.start(event);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    tiltY.set(((event.clientX - box.left) / box.width - 0.5) * 6);
    tiltX.set(-((event.clientY - box.top) / box.height - 0.5) * 4);
  };
  const onWheel = (event: WheelEvent) => {
    // Cards scroll, and scenes (a 3D graph) zoom themselves.
    if ((event.target as HTMLElement).closest("[data-card], [data-chrome]")) return;
    const next = Math.min(MAX_ZOOM_IN, Math.max(1, zoomIn * Math.exp(-event.deltaY * 0.0015)));
    setZoomIn(next);
    if (next === 1) recenter();
  };
  const centreY = TOP + area.height / 2;
  return <div
    ref={roomRef}
    onPointerDown={onPointerDown}
    onPointerMove={onPointerMove}
    onWheel={onWheel}
    onDoubleClick={(event) => { if (!(event.target as HTMLElement).closest("[data-card], [data-chrome]")) recenter(); }}
    className="absolute inset-0 z-[1] cursor-grab touch-none overflow-hidden select-none active:cursor-grabbing"
    style={{ perspective: PERSPECTIVE, perspectiveOrigin: `50% ${centreY}px` }}
  >
    <Sky colors={sky} />
    <motion.div
      drag
      dragControls={controls}
      dragListener={false}
      dragConstraints={{ left: -slackX, right: slackX, top: -slackY, bottom: slackY }}
      dragElastic={0.18}
      dragTransition={{ power: 0.2, timeConstant: 240, bounceStiffness: 260, bounceDamping: 30 }}
      className="absolute inset-x-0"
      style={{ top: TOP, height: area.height, x, y, rotateX: tiltX, rotateY: tiltY, transformStyle: "preserve-3d" }}
    >
      <motion.div className="absolute inset-0" style={{ scale: zoom, transformStyle: "preserve-3d" }}>
        <motion.div className="absolute top-1/2 left-1/2 size-0" style={{ x: offsetX, y: offsetY, transformStyle: "preserve-3d" }}>
          <GlobeContext.Provider value={{ x, y, zoom, offsetX, offsetY, area }}>{cards}</GlobeContext.Provider>
        </motion.div>
      </motion.div>
    </motion.div>
    {chrome}
    <RecenterButton onClick={recenter} visible={zoomIn > 1} />
  </div>;
}

function RecenterButton({ onClick, visible }: { onClick(): void; visible: boolean }) {
  return <motion.button
    data-chrome
    type="button"
    onClick={onClick}
    aria-label="Mostra tutto"
    initial={false}
    animate={{ opacity: visible ? 1 : 0, scale: visible ? 1 : 0.9 }}
    className={cn("absolute right-4 bottom-36 z-[2] flex items-center gap-1.5 rounded-full bg-white/85 px-3 py-1.5 text-xs text-slate-700 shadow ring-1 ring-black/5 backdrop-blur", !visible && "pointer-events-none")}
  ><RotateCcw className="size-3.5" />Mostra tutto</motion.button>;
}

/** Soft clouds of the hour's three colours, drifting slowly. */
function Sky({ colors: [a, b, c] }: { colors: [string, string, string] }) {
  return <motion.div
    aria-hidden="true"
    className="absolute inset-0"
    animate={{ background: `radial-gradient(60% 50% at 20% 85%, ${a} 0%, transparent 70%), radial-gradient(55% 45% at 80% 80%, ${b} 0%, transparent 70%), linear-gradient(180deg, ${c} 0%, ${c} 100%)` }}
    transition={{ duration: 1.2, ease: EASE_OUT }}
  >
    <div className="canvas-clouds absolute inset-[-20%] opacity-60" />
  </motion.div>;
}

interface CanvasCardProps { id: string; spot: Placed; width: number; index: number; borderless?: boolean; onHeight(key: string, height: number): void; children: ReactNode }

/** A card on the globe: it bends with its place on screen and lifts flat to the front on hover. Borderless ones float with no frame at all. */
function CanvasCard({ id, spot, width, index, borderless, onHeight, children }: CanvasCardProps) {
  const inner = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = inner.current;
    if (!element) return;
    // offsetHeight ignores transforms, so zoom and depth never feed back into the layout.
    const report = () => onHeight(id, element.offsetHeight);
    report();
    const observer = new ResizeObserver(report);
    observer.observe(element);
    return () => observer.disconnect();
  }, [id, onHeight]);
  const globe = useContext(GlobeContext)!;
  // 0 on the globe, 1 lifted flat to the front while hovered.
  const lift = useSpring(0, { stiffness: 260, damping: 26 });
  const bend = useTransform([globe.x, globe.y, globe.zoom, globe.offsetX, globe.offsetY, lift], ([panX, panY, zoom, offsetX, offsetY, up]: number[]) => {
    const curve = bendAt((offsetX! + spot.x) * zoom! + panX!, (offsetY! + spot.y) * zoom! + panY!, globe.area);
    const flat = 1 - up!;
    return { rotateX: curve.rotateX * flat, rotateY: curve.rotateY * flat, z: curve.z * flat + up! * 260, scale: curve.scale * flat + up! * 1.04 };
  });
  const rotateX = useTransform(bend, (value) => value.rotateX);
  const rotateY = useTransform(bend, (value) => value.rotateY);
  const z = useTransform(bend, (value) => value.z);
  const scale = useTransform(bend, (value) => value.scale);
  return <motion.div
    data-card
    initial={{ x: spot.x, y: spot.y + 40, z: spot.z - 200 }}
    animate={{ x: spot.x, y: spot.y, z: spot.z }}
    exit={{ z: spot.z - 200 }}
    onHoverStart={() => lift.set(1)}
    onHoverEnd={() => lift.set(0)}
    transition={{ ...SPRING, delay: Math.min(index, 10) * 0.04 }}
    className={cn("absolute size-0", spot.hidden && "pointer-events-none")}
    style={{ transformStyle: "preserve-3d" }}
  >
    {/* Placement, then the globe bend and hover lift, then the card. Opacity sits on the card itself:
        on an outer layer it would flatten the 3D of everything inside. */}
    <motion.div style={{ rotateX, rotateY, z, scale, transformStyle: "preserve-3d" }}>
      <motion.div
        ref={inner}
        initial={{ opacity: 0 }}
        animate={{ opacity: spot.hidden ? 0 : 1 }}
        transition={{ duration: 0.4, ease: EASE_OUT }}
        style={{ width }}
        className={cn(
          "absolute -translate-x-1/2 -translate-y-1/2 cursor-auto select-text",
          borderless ? "" : "overflow-hidden rounded-3xl bg-card/95 shadow-[0_20px_60px_-20px_rgba(15,23,42,0.35)] ring-1 ring-black/5 backdrop-blur [&>section]:border-0 [&>section]:px-5 [&>section]:pt-4",
        )}
      >
        {children}
      </motion.div>
    </motion.div>
  </motion.div>;
}

function SuggestionCard({ due }: { due: DueSuggestion }) {
  const { suggestion } = due;
  const now = due.distance <= 5;
  const client = useQueryClient();
  const dismiss = useMutation({
    mutationFn: async () => {
      const target: CanvasDismissal = { instanceId: suggestion.instanceId, id: suggestion.id };
      const result = await postJson<{ dismissed: boolean }>("/api/canvas/dismiss", target);
      if (!result.dismissed) throw new Error("Suggestion unavailable");
    },
    onSettled: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ["canvas"] }),
        client.invalidateQueries({ queryKey: ["main"] }),
      ]);
    },
  });

  return <div className="p-5">
    <div className="flex items-center gap-3">
      <span className={cn("grid size-10 place-items-center rounded-2xl", now ? "bg-foreground text-background" : "bg-muted text-muted-foreground")}><Clock className="size-4" /></span>
      <div className="min-w-0">
        <p className="text-sm font-medium">Alle {clock(due.localMinute)}</p>
        <p className="text-xs text-muted-foreground">{whenLabel(due)}{suggestion.detail ? ` · ${suggestion.detail}` : ""}</p>
      </div>
    </div>
    <p className="mt-4 text-[15px] leading-6 break-words first-letter:uppercase">{suggestion.title}</p>
    {suggestion.prompt !== suggestion.title ? <p className="mt-1 max-h-32 overflow-y-auto text-sm break-words whitespace-pre-wrap text-muted-foreground">{suggestion.prompt}</p> : null}
    <div className="mt-4 flex gap-2">
      <button type="button" onClick={() => askInChat(suggestion.prompt)} disabled={dismiss.isPending} className="flex-1 rounded-full bg-foreground px-4 py-2 text-sm font-medium text-background transition-opacity hover:opacity-85">Fallo ora</button>
      {suggestion.dismissible ? <button type="button" onClick={() => dismiss.mutate()} disabled={dismiss.isPending} className="rounded-full bg-muted px-4 py-2 text-sm text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50">Non più</button> : null}
    </div>
    {dismiss.isError ? <p role="alert" className="mt-2 text-xs text-destructive">Non ho potuto rimuovere il suggerimento. Riprova.</p> : null}
  </div>;
}

function QuietCard({ minute, pending, failed }: { minute: number; pending: boolean; failed: boolean }) {
  if (pending) return <p className="p-5 text-sm text-muted-foreground">Cerco suggerimenti…</p>;
  if (failed) return <p role="alert" className="p-5 text-sm text-muted-foreground">Suggerimenti non disponibili. <a className="underline" href="#main">Apri Main</a></p>;

  return <div className="p-5">
    <p className="text-sm font-medium">Niente in programma verso le {clock(minute)}</p>
    <p className="mt-1 text-sm text-muted-foreground">Sposta l’orario qui sotto per vedere gli altri suggerimenti o <a className="underline" href="#main">apri i tuoi plugin</a>.</p>
  </div>;
}

function SummaryCard({ entry: { instanceId, summary } }: { entry: MainEntry }) {
  const description = summary.items?.[0]?.title || summary.description;
  const metrics = summary.metrics?.slice(0, 3) ?? [];
  const status = summary.status === "attention" ? "Da controllare" : summary.status === "busy" ? "In corso" : "";

  return <a href={mainHref(instanceId)} className="block p-5 transition-colors hover:bg-muted/50">
    <div className="flex items-center justify-between gap-3">
      <h3 className="truncate text-sm font-medium">{summary.title}</h3>
      <ArrowUpRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    </div>
    {status ? <p className="mt-1 text-xs font-medium">{status}</p> : null}
    {description ? <p className="mt-2 line-clamp-3 text-sm break-words text-muted-foreground">{description}</p> : null}
    {metrics.length ? <dl className="mt-3 flex flex-wrap gap-4">
      {metrics.map((metric, index) => <div key={index} className="min-w-0">
        <dt className="truncate text-xs text-muted-foreground">{metric.label}</dt>
        <dd className="truncate text-sm font-medium">{metric.value}</dd>
      </div>)}
    </dl> : null}
  </a>;
}

function AnswerCard({ question, children }: { question: string; children: ReactNode }) {
  return <div className="max-h-[440px] overflow-y-auto overscroll-contain p-5">
    <p className="mb-3 truncate text-xs text-muted-foreground">{question}</p>
    {children}
  </div>;
}

function Greeting({ text, minute, dark, count }: { text: string; minute: number; dark: boolean; count: number }) {
  return <div data-chrome className={cn("pointer-events-none absolute top-4 left-1/2 z-[2] -translate-x-1/2 rounded-3xl px-6 py-3 text-center ring-1 backdrop-blur-xl transition-colors duration-700", dark ? "bg-slate-900/75 text-white ring-white/15" : "bg-white/85 text-slate-800 ring-black/5")}>
    <motion.p key={text} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="text-xl font-medium tracking-tight">{text}</motion.p>
    <p className={cn("mt-1 text-sm", dark ? "text-white/60" : "text-slate-500")}>{clock(minute)} · {count ? `${count} ${count === 1 ? "suggerimento" : "suggerimenti"}` : "nessun suggerimento vicino"}</p>
  </div>;
}

/** Bottom dock: ask anything, or drag the hour to see what the canvas would open on at another time. */
function TimeDock({ minute, live, dark, onScrub }: { minute: number; live: boolean; dark: boolean; onScrub(minute?: number): void }) {
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim()) return input.current?.focus();
    askInChat(text.trim());
    setText("");
  };
  const ticks = useMemo(() => [0, 6, 12, 18, 24], []);
  return <div data-chrome className="absolute inset-x-0 bottom-0 z-[2] flex justify-center p-4 sm:p-6">
    <div className={cn("w-full max-w-xl rounded-3xl p-3 shadow-[0_20px_60px_-25px_rgba(15,23,42,0.45)] ring-1 backdrop-blur-xl", dark ? "bg-white/10 text-white ring-white/15" : "bg-white/70 ring-black/5")}>
      <form onSubmit={submit} className="flex items-center gap-2">
        <input ref={input} value={text} onChange={(event) => setText(event.target.value)} placeholder="Chiedi a PLAIOS" aria-label="Chiedi a PLAIOS" className="min-w-0 flex-1 bg-transparent px-3 py-2 text-[15px] outline-none placeholder:text-current placeholder:opacity-50" />
        <button type="submit" aria-label="Invia" className={cn("grid size-9 place-items-center rounded-full transition-opacity hover:opacity-85", dark ? "bg-white text-slate-900" : "bg-slate-900 text-white")}><ArrowUp className="size-4" /></button>
      </form>
      <div className="mt-2 flex items-center gap-3 px-2">
        <span className="w-11 text-xs opacity-70">{clock(minute)}</span>
        <label className="relative flex-1">
          <span className="sr-only">Ora del canvas</span>
          <input type="range" min={0} max={1439} step={5} value={minute} onChange={(event) => onScrub(Number(event.target.value))} className="canvas-range w-full" />
          <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 -bottom-3 flex justify-between text-[10px] opacity-40">{ticks.map((hour) => <span key={hour}>{hour}</span>)}</span>
        </label>
        <button type="button" onClick={() => onScrub(undefined)} disabled={live} className="rounded-full px-2 py-1 text-xs opacity-70 transition-opacity hover:opacity-100 disabled:opacity-30">Live</button>
      </div>
    </div>
  </div>;
}
