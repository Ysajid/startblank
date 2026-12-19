// Blank mode's sounds, made in the browser with Web Audio: no files to
// download, and nothing plays until the writer picks a sound (browsers only
// allow audio after a click or key press anyway).

export type AmbientSound = "off" | "rain" | "waves" | "brown" | "pink" | "white";

export const AMBIENT_SOUNDS: { value: AmbientSound; label: string; title: string }[] = [
  { value: "off", label: "Off", title: "Silence" },
  { value: "rain", label: "Rain", title: "Steady rain" },
  { value: "waves", label: "Waves", title: "Slow waves on a shore" },
  { value: "brown", label: "Brown", title: "Brown noise: deep and low, like a distant fan" },
  { value: "pink", label: "Pink", title: "Pink noise: soft and even" },
  { value: "white", label: "White", title: "White noise, softened" },
];

export function isAmbientSound(value: unknown): value is AmbientSound {
  return AMBIENT_SOUNDS.some((s) => s.value === value);
}

let ctx: AudioContext | null = null;

function context(): AudioContext {
  ctx ??= new AudioContext({ latencyHint: "interactive" });
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

type Color = "white" | "pink" | "brown";
const buffers = new Map<string, AudioBuffer>();

// A few seconds of noise, looped; each channel is its own noise, so it
// sounds wide rather than coming from the middle of the head.
function noise(ac: AudioContext, color: Color, seconds = 8): AudioBuffer {
  const cached = buffers.get(color);
  if (cached) return cached;
  const length = Math.floor(ac.sampleRate * seconds);
  const buffer = ac.createBuffer(2, length, ac.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      if (color === "white") {
        data[i] = white * 0.5;
      } else if (color === "pink") {
        // Paul Kellet's filter.
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.969 * b2 + white * 0.153852;
        b3 = 0.8665 * b3 + white * 0.3104856;
        b4 = 0.55 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.016898;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
        b6 = white * 0.115926;
      } else {
        last = (last + 0.02 * white) / 1.02;
        data[i] = last * 3.5;
      }
    }
    if (color === "brown") {
      // Brown noise wanders; tilt it so the loop's ends meet without a click.
      const drift = data[length - 1] - data[0];
      for (let i = 0; i < length; i++) data[i] -= (drift * i) / (length - 1);
    }
  }
  buffers.set(color, buffer);
  return buffer;
}

// Rain's patter: short, bright ticks scattered at random over a loop.
function drops(ac: AudioContext, seconds = 6): AudioBuffer {
  const cached = buffers.get("drops");
  if (cached) return cached;
  const length = Math.floor(ac.sampleRate * seconds);
  const buffer = ac.createBuffer(2, length, ac.sampleRate);
  const decay = Math.floor(ac.sampleRate * 0.012);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    const count = Math.floor(seconds * 60);
    for (let d = 0; d < count; d++) {
      const at = Math.floor(Math.random() * (length - decay));
      const amp = 0.08 + Math.random() ** 3 * 0.5;
      for (let i = 0; i < decay; i++) {
        data[at + i] += (Math.random() * 2 - 1) * amp * Math.exp((-6 * i) / decay);
      }
    }
  }
  buffers.set("drops", buffer);
  return buffer;
}

function loop(ac: AudioContext, buffer: AudioBuffer): AudioBufferSourceNode {
  const source = ac.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  // Start somewhere random so a restarted sound doesn't repeat itself.
  source.start(0, Math.random() * buffer.duration);
  return source;
}

function filter(ac: AudioContext, type: BiquadFilterType, frequency: number, q = 0.7): BiquadFilterNode {
  const node = ac.createBiquadFilter();
  node.type = type;
  node.frequency.value = frequency;
  node.Q.value = q;
  return node;
}

function gain(ac: AudioContext, value: number): GainNode {
  const node = ac.createGain();
  node.gain.value = value;
  return node;
}

// Builds one sound into `out`; returns the nodes to stop later.
function build(ac: AudioContext, sound: Exclude<AmbientSound, "off">, out: AudioNode): AudioScheduledSourceNode[] {
  switch (sound) {
    case "white": {
      const src = loop(ac, noise(ac, "white"));
      src.connect(filter(ac, "lowpass", 8000)).connect(gain(ac, 0.35)).connect(out);
      return [src];
    }
    case "pink": {
      const src = loop(ac, noise(ac, "pink"));
      src.connect(gain(ac, 0.7)).connect(out);
      return [src];
    }
    case "brown": {
      const src = loop(ac, noise(ac, "brown"));
      src.connect(filter(ac, "lowpass", 900)).connect(gain(ac, 0.9)).connect(out);
      return [src];
    }
    case "rain": {
      const bed = loop(ac, noise(ac, "pink"));
      bed.connect(filter(ac, "highpass", 400)).connect(filter(ac, "lowpass", 6000)).connect(gain(ac, 0.55)).connect(out);
      const patter = loop(ac, drops(ac));
      patter.connect(filter(ac, "bandpass", 2600, 0.8)).connect(gain(ac, 0.6)).connect(out);
      return [bed, patter];
    }
    case "waves": {
      // A low rumble and a brighter wash, both swelling every ~11 seconds.
      const swell = ac.createGain();
      swell.gain.value = 0.45;
      const lfo = ac.createOscillator();
      lfo.frequency.value = 0.09;
      lfo.connect(gain(ac, 0.38)).connect(swell.gain);
      lfo.start();
      const rumble = loop(ac, noise(ac, "brown"));
      rumble.connect(filter(ac, "lowpass", 700)).connect(swell);
      const wash = loop(ac, noise(ac, "pink"));
      wash.connect(filter(ac, "bandpass", 1200, 0.5)).connect(gain(ac, 0.45)).connect(swell);
      swell.connect(out);
      return [lfo, rumble, wash];
    }
  }
}

const FADE = 0.6; // seconds

class Ambience {
  private master: GainNode | null = null;
  private playing: { sound: AmbientSound; out: GainNode; sources: AudioScheduledSourceNode[] } | null = null;

  // Plays `sound` (crossfading from whatever played before); "off" fades out.
  play(sound: AmbientSound, volume: number) {
    if (this.playing?.sound === sound) {
      this.setVolume(volume);
      return;
    }
    this.fadeOut();
    if (sound === "off") return;
    const ac = context();
    this.master ??= (() => {
      const m = ac.createGain();
      m.connect(ac.destination);
      return m;
    })();
    this.master.gain.setTargetAtTime(curve(volume), ac.currentTime, 0.05);
    const out = gain(ac, 0);
    out.connect(this.master);
    out.gain.setTargetAtTime(1, ac.currentTime, FADE / 3);
    this.playing = { sound, out, sources: build(ac, sound, out) };
  }

  setVolume(volume: number) {
    if (!this.master || !ctx) return;
    this.master.gain.setTargetAtTime(curve(volume), ctx.currentTime, 0.05);
  }

  stop() {
    this.fadeOut();
  }

  private fadeOut() {
    const old = this.playing;
    this.playing = null;
    if (!old || !ctx) return;
    old.out.gain.setTargetAtTime(0, ctx.currentTime, FADE / 3);
    const end = ctx.currentTime + FADE * 2;
    for (const source of old.sources) source.stop(end);
    window.setTimeout(() => old.out.disconnect(), FADE * 2000 + 100);
  }
}

// Sliders feel linear when the gain isn't.
function curve(volume: number) {
  return Math.max(0, Math.min(1, volume)) ** 2;
}

export const ambience = new Ambience();

export type KeyKind = "key" | "space" | "enter" | "delete";

// Key sounds are made once, ahead of time: a crisp tick (filtered noise
// that dies away in a few milliseconds) over a short "thock" (a low tone).
// A press then only plays a ready buffer, which starts with no work to do.
const CLICK_VARIANTS = 6;
let clicks: Record<KeyKind, AudioBuffer[]> | null = null;

function makeClick(ac: AudioContext, body: number, bodyAmp: number, bodyDecay: number, tickDecay: number): AudioBuffer {
  const rate = ac.sampleRate;
  const length = Math.floor(rate * 0.09);
  const buffer = ac.createBuffer(1, length, rate);
  const data = buffer.getChannelData(0);
  let prevIn = 0;
  let prevOut = 0;
  let peak = 0;
  for (let i = 0; i < length; i++) {
    const t = i / rate;
    const white = Math.random() * 2 - 1;
    // One-pole high-pass: keeps the tick bright and short.
    const hp = 0.85 * (prevOut + white - prevIn);
    prevIn = white;
    prevOut = hp;
    const tick = hp * Math.exp(-t / tickDecay);
    const thock = Math.sin(2 * Math.PI * body * t) * Math.exp(-t / bodyDecay) * bodyAmp;
    data[i] = tick + thock;
    peak = Math.max(peak, Math.abs(data[i]));
  }
  for (let i = 0; i < length; i++) data[i] = (data[i] / peak) * 0.9;
  return buffer;
}

function clickBuffers(ac: AudioContext): Record<KeyKind, AudioBuffer[]> {
  if (clicks) return clicks;
  const vary = (n: number) => n * (0.9 + Math.random() * 0.2);
  const many = (make: () => AudioBuffer) => Array.from({ length: CLICK_VARIANTS }, make);
  clicks = {
    key: many(() => makeClick(ac, vary(420), 0.6, 0.012, 0.004)),
    delete: many(() => makeClick(ac, vary(330), 0.7, 0.014, 0.004)),
    space: many(() => makeClick(ac, vary(190), 1.1, 0.03, 0.005)),
    enter: many(() => makeClick(ac, vary(160), 1.2, 0.035, 0.006)),
  };
  return clicks;
}

// Starts the audio system and makes the key sounds, so the first press
// isn't late. Call it from a click or key press (browsers require one).
export function warmUpKeys() {
  clickBuffers(context());
}

let lastClick = 0;

export function keyClick(kind: KeyKind, volume: number) {
  const ac = context();
  const now = ac.currentTime;
  if (now - lastClick < 0.02) return; // held keys repeat fast
  lastClick = now;
  const options = clickBuffers(ac)[kind];
  const source = ac.createBufferSource();
  source.buffer = options[Math.floor(Math.random() * options.length)];
  source.playbackRate.value = 0.96 + Math.random() * 0.08;
  const level = ac.createGain();
  level.gain.value = curve(volume) * (kind === "key" || kind === "delete" ? 0.9 : 1);
  source.connect(level).connect(ac.destination);
  source.start();
}
