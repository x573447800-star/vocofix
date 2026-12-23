// Playback only. Do not put mic, analysis or mix/export paths through this bus.
export const mobilePlayback = (typeof navigator !== 'undefined' && (/iPhone|iPad|iPod|Android|Mobile/i.test(navigator.userAgent) ||
  (navigator.maxTouchPoints > 1 && (navigator.platform === 'MacIntel' || globalThis.matchMedia?.('(pointer: coarse)').matches))));

const outputs = new WeakMap();
const taps = new WeakMap();
export function instrumentOutput(ctx) {
  if (outputs.has(ctx)) return outputs.get(ctx);
  // 录音接口：琴声最终输出同时送一份到 tap（未接任何东西时不参与播放，不影响平时听感）
  const tap = ctx.createGain();
  if (!mobilePlayback) {
    const input = ctx.createGain();
    input.connect(ctx.destination);
    input.connect(tap);
    outputs.set(ctx, input);
    taps.set(ctx, tap);
    return input;
  }
  // Let quiet notes through unchanged. Gently round off dense chords and key rolls.
  const input = ctx.createGain();
  input.gain.value = 0.25;
  const shaper = ctx.createWaveShaper();
  const shape = new Float32Array(4097);
  for (let i = 0; i < shape.length; i++) {
    const x = (i / (shape.length - 1) * 2 - 1) * 4;
    const a = Math.abs(x);
    shape[i] = a <= 0.72 ? x : Math.sign(x) * (0.72 + 0.17 * Math.tanh((a - 0.72) / 0.17));
  }
  shaper.curve = shape;
  input.connect(shaper).connect(ctx.destination);
  shaper.connect(tap);
  outputs.set(ctx, input);
  taps.set(ctx, tap);
  return input;
}

// 跟琴录音用：返回与扬声器听到的一致的琴声信号节点
export function instrumentTap(ctx) {
  instrumentOutput(ctx);
  return taps.get(ctx);
}

export function guideEnvelope(gain, start, duration, attack) {
  gain.setValueAtTime(0.001, start);
  gain.linearRampToValueAtTime(mobilePlayback ? 0.57 : 0.38, start + attack);
  if (mobilePlayback) {
    gain.exponentialRampToValueAtTime(0.39, start + duration * 0.36);
    gain.exponentialRampToValueAtTime(0.18, start + duration * 0.72);
  }
  gain.exponentialRampToValueAtTime(0.001, start + duration);
}
