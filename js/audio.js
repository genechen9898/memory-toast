/**
 * 音效：全部用 Web Audio API 即時合成（無外部音檔、無版權問題）。
 * iOS Safari 限制：AudioContext 必須在使用者手勢中建立/恢復，因此在第一次觸控或點擊時才啟用。
 */
let ctx = null;
let enabled = true;
let unlocked = false;

export function setSoundEnabled(on) {
  enabled = !!on;
}
export function isSoundEnabled() {
  return enabled;
}

export function unlockAudio() {
  if (unlocked) return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = ctx || new AC();
    if (ctx.state === 'suspended') ctx.resume();
    // 播放一個無聲的 buffer，解除 iOS 的靜音鎖
    const b = ctx.createBuffer(1, 1, 22050);
    const s = ctx.createBufferSource();
    s.buffer = b;
    s.connect(ctx.destination);
    s.start(0);
    unlocked = true;
  } catch {
    /* 不支援音效時靜默略過 */
  }
}

export function installAudioUnlock() {
  const once = () => {
    unlockAudio();
    if (unlocked) {
      window.removeEventListener('pointerdown', once, true);
      window.removeEventListener('keydown', once, true);
    }
  };
  window.addEventListener('pointerdown', once, true);
  window.addEventListener('keydown', once, true);
  // 從背景回到前景時 iOS 會暫停 AudioContext
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
  });
}

function tone(freq, start, dur, { type = 'sine', gain = 0.18, slideTo = null } = {}) {
  const t0 = ctx.currentTime + start;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t0);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t0);
  o.stop(t0 + dur + 0.05);
}

const SOUNDS = {
  flip: () => {
    tone(520, 0, 0.08, { type: 'triangle', gain: 0.12, slideTo: 760 });
  },
  click: () => tone(660, 0, 0.05, { type: 'sine', gain: 0.07 }),
  match: () => tone(880, 0, 0.12, { type: 'triangle', gain: 0.12 }),
  fail: () => {
    tone(392, 0, 0.18, { type: 'sine', gain: 0.1 });
    tone(330, 0.14, 0.26, { type: 'sine', gain: 0.09 });
  },
  success: () => {
    [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.08, 0.22, { type: 'triangle', gain: 0.14 }));
  },
  win: () => {
    [523, 659, 784, 659, 784, 1047, 1319].forEach((f, i) => tone(f, i * 0.11, 0.3, { type: 'triangle', gain: 0.15 }));
  },
  turn: () => tone(740, 0, 0.12, { type: 'sine', gain: 0.08 }),
};

export function play(name) {
  if (!enabled || !ctx || !unlocked) return;
  try {
    if (ctx.state === 'suspended') ctx.resume();
    SOUNDS[name]?.();
  } catch {
    /* ignore */
  }
}
