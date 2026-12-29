import { useEffect, useRef, type RefObject } from "react";
import { quiet, type Signal } from "./audio.js";
import { filaments } from "./filaments.js";
import { particleField } from "./particles.js";

interface Activity {
  listening: boolean;
  compact: boolean;
  audio: RefObject<Signal | null>;
}

function animate(canvas: HTMLCanvasElement, readActivity: () => Activity) {
  const heart = canvas.parentElement!;
  const media = matchMedia("(prefers-reduced-motion: reduce)");
  let particles = particleField(canvas);
  let layer = particles ?? filaments(canvas);

  let visible = true;
  let frame = 0;
  let last = 0;
  let time = 0;
  let breathPhase = 0;
  let amplitude = 0;
  let bass = 0;
  let middle = 0;
  let treble = 0;

  function draw(now: number) {
    const { listening, compact, audio } = readActivity();
    if (!visible || document.hidden || (media.matches && !listening)) return;

    frame = requestAnimationFrame(draw);
    if (now - last < (media.matches ? 80 : listening ? 15 : 31)) return;

    const step = Math.min(now - last, 65) / 1000;
    last = now;
    const signal = audio.current?.sample() ?? quiet;

    // Lift quiet speech while keeping loud syllables distinct near the top of the range.
    const level = 0.62 * Math.sqrt(signal.volume) + 0.38 * signal.volume ** 4;
    const follow = (a: number, b: number, attack = 0.036, release = 0.13) =>
      b + (a - b) * Math.exp(-step / (b > a ? attack : release));
    amplitude = follow(amplitude, level, 0.021, 0.068);

    if (media.matches) {
      heart.style.setProperty("--shine", String(1 + 0.24 * amplitude));
      return;
    }

    bass = follow(bass, signal.low);
    middle = follow(middle, signal.mid);
    treble = follow(treble, signal.high);
    time += step * ((compact ? 0.91 : 1.1) + (listening ? 0.16 : 0) + amplitude * 1.18 + treble * 0.38);
    breathPhase += step * 1.48;

    const breath = Math.sin(breathPhase);
    const scale = 1 + 0.052 * breath * (1 - 0.8 * amplitude) + 0.54 * amplitude + 0.08 * bass;
    const turn = 9 * Math.sin(time * 0.78) + 6 * middle * Math.sin(1.7 * time);

    heart.style.transform = `scale(${scale}) rotate(${turn}deg)`;
    heart.style.setProperty("--shine", String(1 + 0.055 * breath + 0.24 * amplitude));
    heart.style.setProperty("--hue", `${6 * Math.sin(0.86 * time) - 13 * treble}deg`);
    if (particles) heart.style.setProperty("--core", String(0.85 - 0.16 * amplitude));
    layer?.draw(time, amplitude, bass, middle, treble);
  }

  function resume() {
    cancelAnimationFrame(frame);

    if (media.matches || !visible || document.hidden) {
      layer?.clear();
      heart.removeAttribute("style");
      amplitude = bass = middle = treble = 0;
    }

    if (visible && !document.hidden && (!media.matches || readActivity().listening)) {
      frame = requestAnimationFrame(draw);
    }
  }

  function lost(event: Event) {
    event.preventDefault();
    particles = layer = undefined;
    heart.style.removeProperty("--core");
  }

  function restored() {
    particles = layer = particleField(canvas);
    resume();
  }

  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    resume();
  });

  observer.observe(canvas);
  canvas.addEventListener("webglcontextlost", lost);
  canvas.addEventListener("webglcontextrestored", restored);
  document.addEventListener("visibilitychange", resume);
  media.addEventListener("change", resume);

  function dispose() {
    observer.disconnect();
    heart.removeAttribute("style");
    cancelAnimationFrame(frame);
    layer?.dispose();
    canvas.removeEventListener("webglcontextlost", lost);
    canvas.removeEventListener("webglcontextrestored", restored);
    document.removeEventListener("visibilitychange", resume);
    media.removeEventListener("change", resume);
  }

  return { resume, dispose };
}

export function Blob({ onClick, ...activity }: Activity & { onClick: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<ReturnType<typeof animate> | null>(null);
  const state = useRef(activity);
  state.current = activity;

  useEffect(() => {
    if (!canvas.current) return;

    scene.current = animate(canvas.current, () => state.current);
    return scene.current.dispose;
  }, []);

  useEffect(() => {
    scene.current?.resume();
  }, [activity.compact, activity.listening]);

  return (
    <button
      type="button"
      className="blob"
      aria-label={activity.listening ? "Annulla ascolto" : "Parla con PLAIOS"}
      onClick={onClick}
    >
      <span className="heart" aria-hidden="true">
        <span className="energy" />
        <canvas ref={canvas} width="704" height="704" />
      </span>
    </button>
  );
}
