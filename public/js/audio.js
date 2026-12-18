// Tiny WebAudio synth — no audio assets needed.
let ctx = null, master = null, musicTimer = null, noteIdx = 0;
export const audioSettings = { volume: 0.7, muted: false, music: true };

export function initAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = audioSettings.muted ? 0 : audioSettings.volume;
  master.connect(ctx.destination);
  if (audioSettings.music) startMusic();
}
export function applyAudioSettings() {
  if (master) master.gain.value = audioSettings.muted ? 0 : audioSettings.volume;
  if (audioSettings.music && ctx && !musicTimer) startMusic();
  if (!audioSettings.music && musicTimer) { clearInterval(musicTimer); musicTimer = null; }
}
function tone(freq, dur = 0.18, type = 'sine', vol = 0.25, slideTo = null, delay = 0) {
  if (!ctx || audioSettings.muted) return;
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator(), gain = ctx.createGain();
  osc.type = type; osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
  gain.gain.setValueAtTime(vol, t0);
  gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  osc.connect(gain); gain.connect(master);
  osc.start(t0); osc.stop(t0 + dur + 0.02);
}
const MELODY = [523, 587, 659, 784, 659, 587, 523, 440, 523, 587, 659, 587, 523, 392, 440, 523];
function startMusic() {
  if (!ctx || musicTimer) return;
  musicTimer = setInterval(() => {
    if (!audioSettings.music || audioSettings.muted) return;
    tone(MELODY[noteIdx % MELODY.length], 0.32, 'triangle', 0.07);
    if (noteIdx % 4 === 0) tone(MELODY[noteIdx % MELODY.length] / 2, 0.5, 'sine', 0.06);
    noteIdx++;
  }, 340);
}
export const sfx = {
  jump: () => tone(300, 0.22, 'sine', 0.2, 720),
  land: () => tone(160, 0.12, 'sine', 0.15, 80),
  step: (run) => tone(run ? 190 : 150, 0.06, 'triangle', 0.05, 90),
  hide: () => { tone(500, 0.15, 'sine', 0.18, 900); tone(900, 0.2, 'sine', 0.15, 1200, 0.1); },
  capture: () => { tone(880, 0.16, 'square', 0.14); tone(660, 0.16, 'square', 0.14, null, 0.14); tone(990, 0.3, 'square', 0.16, null, 0.28); },
  fall: () => tone(900, 0.5, 'sawtooth', 0.08, 180),
  emote: () => tone(700, 0.14, 'sine', 0.16, 1050),
  click: () => tone(650, 0.07, 'triangle', 0.12),
  win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.35, 'triangle', 0.2, null, i * 0.16)),
  lose: () => [494, 440, 392, 330].forEach((f, i) => tone(f, 0.4, 'triangle', 0.18, null, i * 0.2)),
  countdown: () => tone(1000, 0.12, 'sine', 0.18),
};
