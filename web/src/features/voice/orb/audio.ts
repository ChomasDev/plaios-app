// Read directly from the analyser on animation frames, independently of speech recognition.
export type Spectrum = { volume: number; low: number; mid: number; high: number };
export const quiet: Spectrum = { volume: 0, low: 0, mid: 0, high: 0 };
export interface Signal {
  sample(): Spectrum;
}

const clamp = (x: number) => Math.min(1, Math.max(0, x));

// Soft gate around room noise, then map conversational dB to a useful visual range.
function measure(analyser: AnalyserNode) {
  const wave = new Float32Array(analyser.fftSize);
  const spectrum = new Float32Array(analyser.frequencyBinCount);
  const hz = analyser.context.sampleRate / analyser.fftSize;

  function band(lo: number, hi: number, offset: number) {
    let peak = -Infinity;

    for (let i = Math.ceil(lo / hz); i < hi / hz && i < spectrum.length; i++) {
      peak = Math.max(peak, spectrum[i]);
    }

    return clamp((peak + offset) / 42);
  }

  return () => {
    analyser.getFloatTimeDomainData(wave);
    analyser.getFloatFrequencyData(spectrum);
    let sum = 0;
    for (let i = 0; i < wave.length; i++) sum += wave[i] ** 2;

    const db = 10 * Math.log10(sum / wave.length);
    const volume = clamp((db + 55) / 39);
    if (!volume) return quiet;

    const gate = Math.min(1, volume * 3);
    return {
      volume,
      low: gate * band(75, 330, 66),
      mid: gate * band(330, 1850, 68),
      high: gate * band(1850, 6400, 78),
    };
  };
}

export async function microphone(abort: AbortSignal) {
  abort.throwIfAborted();
  const context = new AudioContext({ latencyHint: "interactive" });
  let stream: MediaStream | undefined;

  function close() {
    abort.removeEventListener("abort", close);
    stream?.getTracks().forEach(track => track.stop());
    if (context.state !== "closed") void context.close().catch(() => undefined);
  }

  abort.addEventListener("abort", close, { once: true });

  try {
    // Unlock the context during the tap. Permission may resolve after the user cancels.
    const running = context.resume().catch(() => undefined);
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { noiseSuppression: true, echoCancellation: true },
      video: false,
    });
    abort.throwIfAborted();
    await running;
    abort.throwIfAborted();

    if (context.state !== "running") throw new Error("AudioContext unavailable");

    const analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.32;
    const source = context.createMediaStreamSource(stream);
    // No recording and no connection to the speakers.
    source.connect(analyser);

    return { sample: measure(analyser), track: stream.getAudioTracks()[0] };
  } catch (error) {
    close();
    throw error;
  }
}

