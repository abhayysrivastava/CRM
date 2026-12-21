// Self-contained sound + visual effects engine (Web Audio API — no asset files).
// Four unique, premium-feeling cues: drop, create, won, lost.

type FxKind = "won" | "lost";
export type FxOrigin = { x: number; y: number };
type FxListener = (k: FxKind, origin?: FxOrigin) => void;

const listeners = new Set<FxListener>();
export function onFx(cb: FxListener) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
function emit(k: FxKind, origin?: FxOrigin) {
  listeners.forEach((l) => l(k, origin));
}

// ---- sound preference ----
const MUTE_KEY = "crm-sound-off";
const CHAT_MUTE_KEY = "crm-chat-sound-off";

export function isMuted(): boolean {
  if (typeof window === "undefined") return false;
  return window.localStorage.getItem(MUTE_KEY) === "1";
}
export function setMuted(m: boolean) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(MUTE_KEY, m ? "1" : "0");
  window.dispatchEvent(new Event("crm-sound-change"));
}
export function isChatSoundMuted(): boolean {
  if (typeof window === "undefined") return false;
  return isMuted() || window.localStorage.getItem(CHAT_MUTE_KEY) === "1";
}
export function setChatSoundMuted(m: boolean) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(CHAT_MUTE_KEY, m ? "1" : "0");
  window.dispatchEvent(new Event("crm-sound-change"));
}

// ---- audio graph (lazy, unlocked by the first user gesture) ----
let ctx: AudioContext | null = null;
let master: GainNode | null = null;

let unlockInstalled = false;

/** Unlock Web Audio playback cleanly on the user's first pointer/key interaction. */
export function installAudioUnlock() {
  if (typeof window === "undefined" || unlockInstalled) return;
  unlockInstalled = true;
  const unlock = () => {
    const c = ac();
    if (c && c.state === "suspended") c.resume().catch(() => {});
    if (c && c.state === "running") {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    }
  };
  window.addEventListener("pointerdown", unlock, { passive: true });
  window.addEventListener("keydown", unlock, { passive: true });
}

function ac(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.42;
    const comp = ctx.createDynamicsCompressor(); // glue + punch
    comp.threshold.value = -18;
    comp.ratio.value = 3;
    master.connect(comp);
    comp.connect(ctx.destination);
  }
  if (ctx.state === "suspended") ctx.resume().catch(() => {});
  return ctx;
}

type ToneOpts = {
  freq: number;
  dur: number;
  type?: OscillatorType;
  delay?: number;
  gain?: number;
  attack?: number;
  release?: number;
  glideTo?: number;
  filter?: number;
  detune?: number;
};

function tone(o: ToneOpts) {
  const c = ac();
  if (!c || !master) return;
  const t0 = c.currentTime + (o.delay ?? 0);
  const osc = c.createOscillator();
  osc.type = o.type ?? "sine";
  osc.frequency.setValueAtTime(o.freq, t0);
  if (o.glideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.glideTo), t0 + o.dur);
  if (o.detune) osc.detune.setValueAtTime(o.detune, t0);

  const g = c.createGain();
  const peak = o.gain ?? 0.3;
  const atk = o.attack ?? 0.008;
  const rel = o.release ?? o.dur;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(peak, t0 + atk);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + atk + rel);

  osc.connect(g);
  if (o.filter) {
    const f = c.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = o.filter;
    g.connect(f);
    f.connect(master);
  } else {
    g.connect(master);
  }
  osc.start(t0);
  osc.stop(t0 + atk + rel + 0.05);
}

// ---- the four cues ----

// Drag & drop — a crisp, clearly audible "pop".
export function playDrop() {
  if (isMuted()) return;
  tone({ freq: 440, glideTo: 180, dur: 0.12, type: "triangle", gain: 0.62, attack: 0.003, release: 0.11 });
  tone({ freq: 900, glideTo: 520, dur: 0.07, type: "square", gain: 0.2, attack: 0.002, release: 0.06 });
  tone({ freq: 1500, dur: 0.05, type: "sine", gain: 0.16, attack: 0.001, release: 0.045 });
}

// New lead — a bright ascending sparkle.
export function playCreate() {
  if (isMuted()) return;
  const notes = [523.25, 659.25, 783.99]; // C5 E5 G5
  notes.forEach((f, i) => {
    tone({ freq: f, dur: 0.18, type: "triangle", gain: 0.26, delay: i * 0.06, attack: 0.005, release: 0.2 });
    tone({ freq: f * 2, dur: 0.12, type: "sine", gain: 0.05, delay: i * 0.06 + 0.02, release: 0.16 });
  });
  tone({ freq: 1046.5, dur: 0.28, type: "sine", gain: 0.1, delay: 0.2, release: 0.32 }); // final chime
}

// Won — a triumphant fanfare that resolves to a shimmering chord.
export function playWon() {
  if (isMuted()) return;
  const seq = [523.25, 659.25, 783.99, 1046.5]; // C major arpeggio up to high C
  seq.forEach((f, i) => {
    tone({ freq: f, dur: 0.3, type: "triangle", gain: 0.3, delay: i * 0.1, attack: 0.006, release: 0.33 });
    tone({ freq: f * 1.5, dur: 0.2, type: "sine", gain: 0.07, delay: i * 0.1, release: 0.24 });
  });
  [1046.5, 1318.5, 1567.98].forEach((f, i) =>
    tone({ freq: f, dur: 0.75, type: "sine", gain: 0.11, delay: 0.42, detune: i * 4, release: 0.85 })
  );
  tone({ freq: 2093, dur: 0.5, type: "triangle", gain: 0.045, delay: 0.5, release: 0.6 }); // sparkle
}

// Lost — a gentle descending minor "sigh".
export function playLost() {
  if (isMuted()) return;
  const seq = [440, 349.23, 293.66]; // A4 → F4 → D4
  seq.forEach((f, i) =>
    tone({ freq: f, dur: 0.34, type: "sine", gain: 0.3, delay: i * 0.15, filter: 1200, attack: 0.02, release: 0.36, detune: -6 })
  );
  tone({ freq: 146.83, dur: 0.95, type: "sine", gain: 0.14, delay: 0.1, filter: 600, release: 1.0 }); // low pad
}

// Incoming chat message — subtle, crisp WhatsApp Web-style two-tone pop.
export function playChatNotification() {
  if (isChatSoundMuted()) return;
  tone({ freq: 1174.66, glideTo: 1244.51, dur: 0.085, type: "sine", gain: 0.24, attack: 0.004, release: 0.08, filter: 3200 });
  tone({ freq: 1567.98, dur: 0.14, type: "sine", gain: 0.2, delay: 0.065, attack: 0.004, release: 0.13, filter: 3600 });
  tone({ freq: 3135.96, dur: 0.09, type: "triangle", gain: 0.04, delay: 0.065, attack: 0.003, release: 0.08 });
}

// ---- public API (sound + matching visual where relevant) ----
export const fx = {
  drop: playDrop,
  create: playCreate,
  chat: playChatNotification,
  won: (origin?: FxOrigin) => { playWon(); emit("won", origin); },
  lost: (origin?: FxOrigin) => { playLost(); emit("lost", origin); },
};

// Center of a DOM element, for localizing the celebration to a button.
export function originOf(el: Element | null | undefined): FxOrigin | undefined {
  if (!el) return undefined;
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}
