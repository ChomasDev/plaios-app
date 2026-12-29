import type { Layout, Point, Size } from "./layout.js";

type Flight = { from: Point; to: Point; arc: Point; delay: number };
const duration = 710;

function pointAt(path: Flight, t: number) {
  const { from, to, arc } = path;
  const bend = 4 * t * (1 - t);
  return {
    x: from.x + (to.x - from.x) * t + bend * arc.x,
    y: from.y + (to.y - from.y) * t + bend * arc.y,
  };
}

function launch(tile: HTMLElement, path: Flight) {
  // The card follows the head of the particle stream, then settles into its slot.
  function step(offset: number, position: number, scale: number, opacity: number, tilt: number) {
    const { x, y } = pointAt(path, position);
    const dx = x - path.to.x;
    const dy = y - path.to.y;
    const turn = tilt * Math.sign(path.to.x - path.from.x);
    return {
      offset,
      opacity,
      transform: `translate(${dx}px,${dy}px) rotate(${turn}deg) scale(${scale})`,
      easing: "cubic-bezier(.25,.55,.41,1)",
    };
  }

  return tile.animate([
    step(0, 0, 0.02, 0, -16),
    step(0.36, 0.46, 0.17, 0.1, -8),
    step(0.66, 0.98, 0.96, 1, -0.5),
    step(0.8, 1.028, 1.035, 1, 0.7),
    step(1, 1, 1, 1, 0),
  ], { duration, delay: path.delay, fill: "backwards" });
}

function trails(canvas: HTMLCanvasElement, { width, height }: Size, orb: HTMLElement, paths: Flight[]) {
  const context = canvas.getContext("2d");
  if (!context) return () => {};

  const ctx = context;
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  ctx.setTransform(ratio, 0, 0, ratio, canvas.width / 2, canvas.height / 2);
  ctx.globalCompositeOperation = "lighter";
  const start = performance.now();
  let frame = 0;

  function clear() {
    cancelAnimationFrame(frame);
    ctx.clearRect(-width / 2, -height / 2, width, height);
  }

  function draw(now: number) {
    ctx.clearRect(-width / 2, -height / 2, width, height);
    let more = false;
    // The core slides during the release. Read its centre once per frame so
    // both the mobile and desktop trails stay connected throughout that move.
    const from = { x: orb.offsetLeft - width / 2, y: orb.offsetTop - height / 2 };
    for (const flight of paths) {
      const t = Math.min(1.38, (now - start - flight.delay) / duration);
      if (t < 1.38) more = true;
      if (t < 0) continue;

      const path = { ...flight, from };
      const color = path.to.y - flight.from.y > 24 ? "#d197ff" : "#71e5ff";
      const head = Math.min(1, t * 1.52);
      const fade = Math.max(0, 1 - t / 1.38);
      const luminance = 0.34 + 0.66 * fade;

      // Arc of light and a tapered spray of small, trailing particles.
      ctx.strokeStyle = ctx.fillStyle = color;
      for (let strand = -1; strand <= 1; strand++) {
        ctx.beginPath();
        for (let j = 0; j <= 32; j++) {
          const s = j / 32 * head;
          const p = pointAt(path, s);
          const twist = 8 * strand * Math.sin(s * 5 + t) * Math.sin(s * Math.PI);
          ctx.lineTo(p.x + twist, p.y - twist);
        }
        ctx.lineWidth = strand ? 0.55 : 0.88 + 0.34 * fade;
        ctx.globalAlpha = (strand ? 0.38 : 0.74) * luminance;
        ctx.stroke();
      }

      for (let j = 0; j < 72; j++) {
        const s = Math.min(1, head * (0.25 + 0.75 * j / 72) + t * 0.11);
        const p = pointAt(path, s);
        const spread = 1 + (0.66 + Math.cos(j) * 0.48) * 14 * t;
        const x = p.x + Math.cos(j * 3.2 + t) * spread;
        const y = p.y + Math.sin(j * 2.3 + t) * spread;
        const size = j % 4 === 0 ? 1.65 : 0.88;
        ctx.globalAlpha = (0.45 + 0.45 * Math.sin(j * 0.6 + t * 3)) * luminance;
        ctx.fillRect(x, y, size, size);
      }

      if (t >= 0.9) continue;
      const dot = pointAt(path, head);
      const glow = ctx.createRadialGradient(dot.x, dot.y, 0, dot.x, dot.y, 24);
      glow.addColorStop(0, "#ffffff");
      glow.addColorStop(0.12, color + "ac");
      glow.addColorStop(0.42, color + "27");
      glow.addColorStop(1, color + "00");
      ctx.globalAlpha = fade;
      ctx.fillStyle = glow;
      ctx.fillRect(dot.x - 24, dot.y - 24, 48, 48);
    }
    if (more) frame = requestAnimationFrame(draw);
  }

  // The final fine filaments remain painted without a second continuous render loop.
  frame = requestAnimationFrame(draw);
  return clear;
}

export function emit(canvas: HTMLCanvasElement, area: Size, orb: HTMLElement,
  origin: Point, destinations: { tile: HTMLElement; to: Point; fresh: boolean }[]) {
  const paths = destinations.map(({ to, fresh }, index) => {
    const dx = to.x - origin.x;
    const dy = to.y - origin.y;
    const direction = index % 2 ? 1 : -1;
    return {
      from: origin, to,
      arc: { x: -dy * 0.17 * direction, y: dx * 0.17 * direction },
      delay: fresh ? 86 + index * 94 : -2 * duration,
    };
  });
  const animations = destinations.flatMap(({ tile, fresh }, i) => fresh ? [launch(tile, paths[i])] : []);
  if (animations.length) animations.push(orb.animate([
    { transform: "scale(1)" },
    { transform: "scale(.84)", offset: 0.17 },
    { transform: "scale(1.17)", offset: 0.39 },
    { transform: "scale(.96)", offset: 0.74 },
    { transform: "scale(1)" },
  ], { duration: 720, easing: "ease-in-out" }));
  const clearTrails = trails(canvas, area, orb, paths);

  return () => {
    clearTrails();
    animations.forEach(animation => animation.cancel());
  };
}

function fold(tile: HTMLElement, x: number, y: number, delay = 0) {
  return tile.animate([
    { opacity: 1, transform: "translate(0,0) scale(1)" },
    { opacity: 0, transform: `translate(${x}px,${y}px) scale(.05)` },
  ], { duration: 245, easing: "cubic-bezier(.58,.06,.82,.59)", delay, fill: "forwards" });
}

export function closeWindow(field: HTMLElement | null, done: () => void) {
  const tile = field?.querySelector<HTMLElement>(".stage .appWindow");
  if (!tile || !field || matchMedia("(prefers-reduced-motion: reduce)").matches) return done();

  const flight = tile.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 110, easing: "ease-in", fill: "forwards" });
  // Keep the active browsing context until its exit ends. Never clone or reload it.
  void flight.finished.then(() => {
    done();
    flight.cancel();
  }, () => {});
}

export function retract(layer: HTMLElement, { origin, positions }: Layout, before: HTMLElement[], after: HTMLElement[]) {
  // Animate inert copies so a new command never has to wait for the previous one.
  const scene = document.createElement("div");
  scene.className = "surface";
  const animations: Promise<Animation>[] = [];
  for (const [index, tile] of before.entries()) {
    // Never duplicate a browsing context to animate it.
    if (after.includes(tile) || tile.matches(".appWindow, .voice-answer")) continue;
    const point = positions[index];
    const x = origin.x - point.x;
    const y = origin.y - point.y;
    const copy = tile.cloneNode(true) as HTMLElement;
    scene.append(copy);
    animations.push(fold(copy, x, y, index * 18).finished);
  }
  if (!animations.length) return;
  layer.replaceChildren(scene);
  void Promise.allSettled(animations).then(() => scene.remove());
}
