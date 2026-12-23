// レジの音。音声ファイルは使わず、その場で合成する。はじめは切ってあり、スイッチで入れる。
let ctx;
let on = false;
let noise;

export const soundOn = () => on;

export function setSound(value) {
  on = value;
  if (!on) return;
  // ブラウザは、操作の中で作った音だけを鳴らす。
  ctx ??= new AudioContext();
  ctx.resume();
  if (!noise) {
    noise = ctx.createBuffer(1, ctx.sampleRate / 2, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
}

function tone(freq, { at = 0, ms = 60, gain = 0.05, type = 'sine', to = freq } = {}) {
  const t = ctx.currentTime + at / 1000;
  const osc = ctx.createOscillator();
  const vol = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (to !== freq) osc.frequency.exponentialRampToValueAtTime(to, t + ms / 1000);
  vol.gain.setValueAtTime(gain, t);
  vol.gain.exponentialRampToValueAtTime(0.0001, t + ms / 1000);
  osc.connect(vol).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + ms / 1000);
}

function hiss(freq, { at = 0, ms = 20, gain = 0.1, q = 1 } = {}) {
  const t = ctx.currentTime + at / 1000;
  const src = ctx.createBufferSource();
  const band = ctx.createBiquadFilter();
  const vol = ctx.createGain();
  src.buffer = noise;
  band.type = 'bandpass';
  band.frequency.value = freq;
  band.Q.value = q;
  vol.gain.setValueAtTime(gain, t);
  vol.gain.exponentialRampToValueAtTime(0.0001, t + ms / 1000);
  src.connect(band).connect(vol).connect(ctx.destination);
  src.start(t, Math.random() * 0.3, ms / 1000);
}

const play = (fn) => (...args) => on && ctx && fn(...args);

/** キーの底打ちと、レジの電子音。 */
export const keySound = play(() => {
  hiss(2600, { ms: 14, gain: 0.16 });
  tone(2093, { ms: 45, gain: 0.03, type: 'square' });
});

/** 印字。1行ごとに紙送りのモーターが鳴る。 */
export const feedSound = play((lines, ms) => {
  for (let i = 0; i < lines; i++) {
    hiss(3800, { at: i * ms, ms: ms * 0.7, gain: 0.07, q: 2 });
    tone(410, { at: i * ms, ms: ms * 0.7, gain: 0.012, type: 'sawtooth' });
  }
});

/** 巻き戻し。モーターの音が上がっていき、止まる手前で下がる。 */
export const rewindSound = play((ms) => {
  for (let at = 0; at < ms; at += 24) hiss(2400 + 2800 * Math.sin((at / ms) * Math.PI), { at, ms: 16, gain: 0.06, q: 3 });
  tone(220, { ms: ms * 0.75, gain: 0.03, type: 'sawtooth', to: 1300 });
  tone(1300, { at: ms * 0.75, ms: ms * 0.25, gain: 0.02, type: 'sawtooth', to: 260 });
});

export const cutSound = play(() => {
  hiss(5200, { ms: 90, gain: 0.2 });
  hiss(1500, { at: 60, ms: 50, gain: 0.16 });
});

export const stampSound = play(() => {
  tone(150, { ms: 130, gain: 0.32, to: 52 });
  hiss(700, { ms: 40, gain: 0.14 });
});

/** 引き出しが開くときの鐘。当たったときだけ。 */
export const bellSound = play(() => {
  tone(2349, { ms: 900, gain: 0.05 });
  tone(4699, { ms: 500, gain: 0.02 });
  tone(6271, { ms: 260, gain: 0.01 });
});

export const errorSound = play(() => {
  tone(311, { ms: 130, gain: 0.04, type: 'square' });
  tone(233, { at: 140, ms: 200, gain: 0.04, type: 'square' });
});
