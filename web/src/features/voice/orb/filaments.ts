const tau = Math.PI * 2;

// Draw the same ribbons as the particle shader over the static core on 2D canvas.
export function filaments(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  canvas.width = canvas.height = 512;
  ctx.translate(256, 256);
  const wave = ctx.createLinearGradient(-163, -191, 98, 171);
  wave.addColorStop(0, "#63ffe2");
  wave.addColorStop(0.35, "#66cdff");
  wave.addColorStop(0.65, "#7786ff");
  wave.addColorStop(1, "#fa8cff");
  ctx.strokeStyle = ctx.fillStyle = wave;
  ctx.globalCompositeOperation = "lighter";

  const clear = () => ctx.clearRect(-256, -256, 512, 512);
  const draw = (time: number, amplitude: number, bass: number, middle: number, treble: number) => {
    clear();

    for (let group = 0; group < 3; group++) {
      const phase = time * 1.18 + group * tau / 3;
      const angle = group * tau / 3 + 0.56 * Math.sin(0.79 * time) + 0.23 * Math.sin(phase);
      const ca = Math.cos(angle);
      const sa = Math.sin(angle);
      const tilt = 0.27 + 0.32 * Math.cos(phase * 0.8);
      const ct = Math.cos(tilt);
      const st = Math.sin(tilt);
      const offset = 0.31 * Math.sin(phase);

      for (let k = 0; k < 12; k++) {
        const lane = (k + 0.5) / 12 - 0.5;
        const fade = 1 - 1.35 * Math.abs(lane);
        ctx.beginPath();

        for (let j = 0; j <= 128; j++) {
          const a = j / 128 * tau;
          const width = 0.38 + 0.2 * Math.sin(3 * a - phase);
          const b = lane * width + offset
            + (0.46 + 0.18 * middle) * Math.cos(2 * a + phase + 0.4 * lane)
            + 0.19 * Math.sin(3 * a - time + group);
          const x = Math.cos(a) * Math.cos(b);
          const y = Math.sin(b);
          const z = Math.sin(a) * Math.cos(b);
          const v = y * ct - z * st;
          const depth = y * st + z * ct;
          const radius = 1.03 + 0.04 * bass + (0.07 + 0.05 * middle) * Math.sin(3 * a + phase + lane)
            + 0.038 * Math.cos(5 * a - time + group);
          const r = 156 * radius / (1 - 0.095 * depth * radius);
          const px = (ca * x - sa * v) * r;
          const py = (sa * x + ca * v) * r;

          if (j === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);

          if ((j + k) % 4 === 0) {
            const crest = (0.5 + 0.5 * Math.cos(a - phase * 1.9 + lane)) ** 6;
            const size = 1.5 + 0.7 * depth + (2.8 + 1.6 * treble) * crest;
            ctx.globalAlpha = (0.22 + 0.42 * crest) * fade * (0.74 + 0.26 * depth);
            ctx.fillRect(px - size / 2, py - size / 2, size, size);
          }

          // Stroke the far half more softly to keep the depth legible at small sizes.
          if (j === 64 || j === 128) {
            ctx.globalAlpha = (0.18 + 0.1 * amplitude) * fade * (j === 64 ? 1 : 0.36);
            ctx.lineWidth = 1.55 + 0.3 * treble;
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(px, py);
          }
        }
      }
    }
  };

  return { draw, clear, dispose: () => ctx.resetTransform() };
}
