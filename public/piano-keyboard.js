import { mobilePlayback, instrumentOutput } from './practice-audio.js?v=145';
import { ensureAudioSession, holdWakeLock, releaseWakeLock, setMediaSession, clearMediaSession } from './mic.js?v=145';
// VocoFix — 1:1 复刻参考站「键盘」与「钢琴练声曲」双引擎（硬件双时钟前瞻排程 + MediaSession 锁屏耳机控制 + 双语 C3/C4 自适应记谱）：
// 1. 独立「键盘」：4 档音域 + 25 键 + 点击浮现「跟唱 X，测音准」联动按钮
// 2. 「钢琴练声曲」：五度/八度/八度高音/十二度 + 高八度圆点(.upper)实时简谱追光条 + 25 键同步亮绿 + 暂停(断点续播)/停止(归零)/录音核对起调
import { isZh } from './i18n.js?v=145';

const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const IS_BLACK = [false, true, false, true, false, false, true, false, true, false, true, false];

// 严格对齐参考站声乐记谱（中央 C = C3 261.63 Hz，A3 = 440.00 Hz）
// 内部 midi 标号沿用标准 MIDI（C3 记谱对应标准 MIDI 60 = 261.63 Hz，A3 记谱对应标准 MIDI 69 = 440.00 Hz）
export function stdMidiToFreq(stdMidi) {
  return 440 * Math.pow(2, (stdMidi - 69) / 12);
}

// 双语自适应记谱：中文界面使用声乐记谱（中央 C = C3 = 261.63 Hz，A3 = 440 Hz），英文界面使用国际 SPN（中央 C = C4 = 261.63 Hz，A4 = 440 Hz）
export function stdMidiToVocalLabel(stdMidi, lang = null) {
  const zh = lang ? String(lang).toLowerCase().startsWith('zh') : isZh();
  const n = NOTE_NAMES[((stdMidi % 12) + 12) % 12];
  const oct = Math.floor(stdMidi / 12) - (zh ? 2 : 1);
  return `${n}${oct}`;
}

const VOCAL_EXERCISES = [
  {
    id: 'five_updown',
    titleZh: '五度',
    titleEn: '5th',
    steps: [
      { n: '1' }, { n: '2' }, { n: '3' }, { n: '4' }, { n: '5' },
      { n: '4' }, { n: '3' }, { n: '2' }, { n: '1' },
    ],
    tipZh: '用「咪」连着唱一遍，上下行保持同样的音量。',
    tipEn: 'Sing smoothly on "mee" up and down at one even volume.',
    pattern: [0, 2, 4, 5, 7, 5, 4, 2, 0],
  },
  {
    id: 'octave_arpeggio',
    titleZh: '八度',
    titleEn: '8th',
    steps: [
      { n: '1' }, { n: '3' }, { n: '5' }, { n: '1', upper: true },
      { n: '5' }, { n: '3' }, { n: '1' },
    ],
    tipZh: '用「呜」把三个音连到高八度，再慢慢唱回来。',
    tipEn: 'Connect all three notes up to the octave on "oo", then descend smoothly.',
    pattern: [0, 4, 7, 12, 7, 4, 0],
  },
  {
    id: 'octave_high_repeat',
    titleZh: '八度高音',
    titleEn: '8th High',
    steps: [
      { n: '1' }, { n: '3' }, { n: '5' },
      { n: '1', upper: true }, { n: '1', upper: true }, { n: '1', upper: true }, { n: '1', upper: true },
      { n: '5' }, { n: '3' }, { n: '1' },
    ],
    tipZh: '高音连续唱四次「呀」，每次起音都轻一点。',
    tipEn: 'Repeat the top octave four times on "yah", keeping each onset light.',
    pattern: [0, 4, 7, 12, 12, 12, 12, 7, 4, 0],
  },
  {
    id: 'twelfth_rossini',
    titleZh: '十二度',
    titleEn: '12th',
    steps: [
      { n: '1' }, { n: '3' }, { n: '5' },
      { n: '1', upper: true }, { n: '3', upper: true }, { n: '5', upper: true },
      { n: '4', upper: true }, { n: '2', upper: true },
      { n: '7' }, { n: '5' }, { n: '4' }, { n: '2' }, { n: '1' },
    ],
    tipZh: '先听一遍下行，再用唇颤音跟琴。跨度大时可以调低起调和终调。',
    tipEn: 'Hear the descent first, then follow with lip trills. Lower the range if needed.',
    pattern: [0, 4, 7, 12, 16, 19, 17, 14, 11, 7, 5, 2, 0],
  },
];

let sharedAudioCtx = null;
function ensureAudioCtx() {
  ensureAudioSession('playback');
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    try { sharedAudioCtx = new Ctor({ latencyHint: 'interactive' }); }
    catch { sharedAudioCtx = new Ctor(); }
  }
  if (sharedAudioCtx.state !== 'running') sharedAudioCtx.resume().catch(() => {});
  return sharedAudioCtx;
}

function schedulePianoVoice(ctx, stdMidi, startAt, holdSec = 1.4, chord = false, activeOscs = null, onEnded = null) {
  const start = Math.max(ctx.currentTime, startAt);
  const freq = stdMidiToFreq(stdMidi);

  const masterGain = ctx.createGain();
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(Math.min(7500, freq * 8), start);
  filter.frequency.exponentialRampToValueAtTime(Math.max(900, freq * 2.2), start + holdSec * 0.72);

  masterGain.gain.setValueAtTime(0.0001, start);
  if (mobilePlayback) {
    const level = chord ? 0.54 : 1;
    masterGain.gain.linearRampToValueAtTime(0.88 * level, start + 0.008);
    masterGain.gain.exponentialRampToValueAtTime(0.53 * level, start + Math.min(0.16, holdSec * 0.38));
    masterGain.gain.exponentialRampToValueAtTime(0.20 * level, start + holdSec * 0.73);
  } else {
    masterGain.gain.linearRampToValueAtTime(0.48, start + 0.008);
    masterGain.gain.exponentialRampToValueAtTime(0.22, start + 0.16);
  }
  masterGain.gain.exponentialRampToValueAtTime(0.0008, start + holdSec);

  [
    { mult: 1, type: 'triangle', gain: 0.72 },
    { mult: 2, type: 'sine', gain: 0.28 },
    { mult: 3, type: 'sine', gain: 0.11 },
    { mult: 4, type: 'sine', gain: 0.05 },
  ].forEach((p) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = p.type;
    osc.frequency.setValueAtTime(freq * p.mult, start);
    g.gain.value = p.gain * (mobilePlayback && freq < 280 && p.mult > 1 ? 1.22 : 1);
    osc.connect(g).connect(filter);
    if (activeOscs) activeOscs.add(osc);
    osc.onended = () => {
      if (activeOscs) activeOscs.delete(osc);
      if (onEnded && p.mult === 1) onEnded();
    };
    osc.start(start);
    osc.stop(start + holdSec + 0.04);
  });

  filter.connect(masterGain).connect(instrumentOutput(ctx));
}

// Keep manual keys off the nonlinear practice bus. A fixed sample clock and
// zero-ended envelopes avoid discontinuities even on a busy main thread.
const keyboardBuses = new WeakMap();
let keyboardEpoch = 0;
function keyboardBus(ctx) {
  if (!keyboardBuses.has(ctx)) {
    const output = ctx.createGain();
    output.connect(ctx.destination);
    keyboardBuses.set(ctx, {
      output, notes: new Map(), voices: new Set(), from: 1, to: 1, t0: 0, t1: 0,
    });
  }
  return keyboardBuses.get(ctx);
}

// Salamander Grand Piano v3 by Alexander Holm (CC BY 3.0).
// See piano-credits.txt for the source, license and changes to the excerpts.
// Decoding never holds up a tap. The oscillator fallback is available offline
// on first launch or if MP3 decoding is unsupported.
let grandBank = null, grandLoad = null;
function prepareGrand() {
  if (grandLoad) return grandLoad;
  const label = document.getElementById('grandStatus');
  const update = (zh, en) => {
    if (!label) return;
    label.disabled = !en.includes('Retry');
    label.dataset.zh = zh;
    label.dataset.en = en;
    label.textContent = isZh() ? zh : en;
  };
  update('正在加载钢琴采样', 'Loading piano samples');
  grandLoad = (async () => {
    const request = await fetch('./grand-148.bin');
    if (!request.ok) throw Error('Missing piano bank');
    const bytes = await request.arrayBuffer(), view = new DataView(bytes);
    const Decoder = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const decoder = new Decoder(2, 128, 44100);
    const bank = new Map();
    let offset = 0;
    // Each record contains the MP3 byte length, measured pitch drift in
    // cents, and an excerpt of the original sample. C2 to C7 in minor thirds.
    for (let root = 36; root <= 96; root += 3) {
      const size = view.getUint32(offset, true), cents = view.getFloat32(offset + 4, true);
      offset += 8;
      if (!size || offset + size > bytes.byteLength || !(Math.abs(cents) < 50)) throw Error('Invalid sample');
      const buffer = await decoder.decodeAudioData(bytes.slice(offset, offset + size));
      offset += size;
      if (buffer.duration < 2.65) throw Error('Incomplete sample');
      const left = buffer.getChannelData(0), right = buffer.getChannelData(buffer.numberOfChannels - 1);
      let peak = 0, onset = 0;
      for (let i = 0; i < buffer.length; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
      if (!(peak > 0)) throw Error('Silent sample');
      while (onset < buffer.length && Math.max(Math.abs(left[onset]), Math.abs(right[onset])) < peak * .028) onset++;
      const start = Math.max(1, onset - Math.round(.004 * buffer.sampleRate));
      bank.set(root, { left, right, start, cents, rate: buffer.sampleRate });
    }
    grandBank = bank;
    update('原声大钢琴', 'Acoustic Grand');
  })().catch(() => {
    grandLoad = null;
    update('合成钢琴 · 轻点重试', 'Synth piano · Retry');
  });
  return grandLoad;
}

function grandSample(ctx, midi, duration) {
  const root = Math.round(midi / 3) * 3, raw = grandBank.get(root);
  const rate = ctx.sampleRate;
  const step = raw.rate / rate * 2 ** ((midi - root - raw.cents / 100) / 12);
  const length = Math.min(Math.round(duration * rate), Math.floor((raw.left.length - 3 - raw.start) / step));
  const buffer = ctx.createBuffer(2, length, rate);
  const left = buffer.getChannelData(0), right = buffer.getChannelData(1);
  const fade = Math.min(.52, duration * .33) * rate;
  // Cubic interpolation for the adjacent semitones. Keep the perspective
  // of the two microphones while making the image narrower on phones.
  const interpolate = (a, i, t) => {
    const p = a[i - 1], q = a[i], r = a[i + 1], s = a[i + 2];
    return q + .5 * t * (r - p + t * (2*p - 5*q + 4*r - s + t * (3*(q-r) + s-p)));
  };
  let peak = 0;
  for (let i = 0; i < length; i++) {
    const pos = raw.start + i * step, k = Math.floor(pos);
    const l = interpolate(raw.left, k, pos-k), r = interpolate(raw.right, k, pos-k);
    const mid = (l+r)*.5, side = (l-r)*(mobilePlayback ? .26 : .40);
    const edge = Math.min(i / (.004 * rate), (length - 1 - i) / fade);
    const w = edge >= 1 ? 1 : .5 - .5 * Math.cos(Math.PI * edge);
    left[i] = (mid + side) * w;
    right[i] = (mid - side) * w;
    peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  }
  const gain = (mobilePlayback ? .65 : .49) / Math.max(.0001, peak);
  const remaining = new Float32Array(Math.ceil(length / 256));
  let bound = 0;
  for (let i = length - 1; i >= 0; i--) {
    left[i] *= gain;
    right[i] *= gain;
    bound = Math.max(bound, Math.abs(left[i]), Math.abs(right[i]));
    if ((i & 255) === 0) remaining[i >> 8] = bound;
  }
  return { buffer, remaining };
}

function keySample(ctx, bus, midi, duration) {
  const sampled = grandBank && midi >= 36 && midi <= 96;
  const id = (sampled ? 'grand/' : 'basic/') + midi + '/' + duration;
  if (bus.notes.has(id)) return bus.notes.get(id);
  if (bus.notes.size >= 16) bus.notes.delete(bus.notes.keys().next().value);
  if (sampled) {
    const note = grandSample(ctx, midi, duration < 1 ? duration : 2.32);
    bus.notes.set(id, note);
    return note;
  }
  const rate = ctx.sampleRate, n = Math.ceil(rate * duration);
  const buffer = ctx.createBuffer(1, n, rate);
  const data = buffer.getChannelData(0);
  const f = stdMidiToFreq(midi), phase = Math.PI * 2 * f / rate;
  const second = f < 175 ? .48 : f < 700 ? .35 : .21;
  const third = f < 700 ? .12 : .065;
  const fourth = 4 * f < rate * .45 ? .044 : 0;
  const attack = .013 * rate, fade = Math.min(.2, duration / 3) * rate;
  const decay = Math.exp(-(duration < 1 ? 3.6 : 2.35) / rate);
  const damp = Math.exp(-2.8 / rate);
  let env = 1, brightness = 1, peak = 0;
  for (let i = 0; i < n; i++) {
    const x = phase * i, s = Math.sin(x), c = Math.cos(x);
    const s2 = 2 * s * c, s3 = 2 * c * s2 - s, s4 = 2 * c * s3 - s2;
    const edge = Math.min(i / attack, (n - 1 - i) / fade);
    const windowGain = edge < 1 ? .5 - .5 * Math.cos(Math.PI * edge) : 1;
    data[i] = windowGain * env * (s + brightness * (second * s2 +
      brightness * (third * s3 + brightness * fourth * s4)));
    peak = Math.max(peak, Math.abs(data[i]));
    env *= decay;
    brightness *= damp;
  }
  // Maximum remaining amplitude per block, including the full attack.
  const remaining = new Float32Array(Math.ceil(n / 256));
  const scale = (mobilePlayback ? .54 : .38) / peak;
  let bound = 0;
  for (let i = n - 1; i >= 0; i--) {
    data[i] *= scale;
    bound = Math.max(bound, Math.abs(data[i]));
    if ((i & 255) === 0) remaining[i >> 8] = bound;
  }
  const note = { buffer, remaining };
  bus.notes.set(id, note);
  return note;
}

function fadeKey(voice, now, fade = .022) {
  if (voice.releasing) return;
  voice.releasing = true;
  voice.gate.gain.setValueAtTime(1, now);
  voice.gate.gain.linearRampToValueAtTime(0, now + fade);
  voice.source.stop(now + fade + .004);
}

function stopManualKeys() {
  keyboardEpoch++;
  const bus = keyboardBuses.get(sharedAudioCtx);
  if (bus) for (const v of bus.voices) fadeKey(v, sharedAudioCtx.currentTime);
}

function playManualKey(ctx, midi, duration, sustain = false) {
  const bus = keyboardBus(ctx);
  const { buffer, remaining } = keySample(ctx, bus, midi, duration);
  const source = ctx.createBufferSource(), gate = ctx.createGain();
  source.buffer = buffer;
  source.connect(gate).connect(bus.output);
  const now = ctx.currentTime, start = now + .009;
  let bound = remaining[0], count = 0, oldest;
  for (const v of bus.voices) {
    if (v.midi === midi) fadeKey(v, now);
    // Keep a chord together. Let the next distinct attack clear older tails
    // in free play, preserving the dedicated sustain option in scales.
    else if (!sustain && start - v.start > .11) fadeKey(v, now, .075);
    if (!v.releasing) {
      if (!oldest) oldest = v;
      count++;
    }
    // Include notes being released until their last audio frame has played.
    const block = Math.max(0, Math.floor((now - v.start) * ctx.sampleRate / 256));
    bound += v.remaining[block] || 0;
  }
  if (count >= 8) fadeKey(oldest, now);

  // Finish reducing the level before the new note starts. Interpolate the
  // previous ramp when another finger lands in the same render interval.
  const target = Math.min(1, .8 / bound);
  const level = now >= bus.t1 ? bus.to :
    bus.from + (bus.to - bus.from) * ((now - bus.t0) / (bus.t1 - bus.t0));
  const gain = bus.output.gain;
  gain.cancelScheduledValues(now);
  gain.linearRampToValueAtTime(level, now);
  const end = target > level ? now + .045 : start;
  gain.linearRampToValueAtTime(target, end);
  Object.assign(bus, { from: level, to: target, t0: now, t1: end });

  const voice = { source, gate, midi, start, remaining };
  bus.voices.add(voice);
  source.onended = () => {
    bus.voices.delete(voice);
    source.disconnect();
    gate.disconnect();
  };
  source.start(start);
}

async function synthPianoNote(stdMidi, holdSec = 1.4, sustain = false) {
  const ctx = ensureAudioCtx(), epoch = keyboardEpoch;
  if (ctx.state !== 'running') {
    try { await ctx.resume(); } catch { return; }
  }
  if (epoch === keyboardEpoch && ctx.state === 'running') playManualKey(ctx, stdMidi, holdSec, sustain);
}

// 供自动化测试与双时钟调度器共用的纯确定性步进状态机（零累积漂移）
export function stepScaleCursor(cursor, pattern, startMidi, endMidi, bpm, sustainOn = true, inhaleSec = 0.5) {
  const stepSec = 60 / Math.max(60, Math.min(180, Number(bpm) || 95));
  const at = cursor.nextTime;
  if (cursor.phase === 'chord') {
    const hold = Math.max(0.45, stepSec * 1.15);
    cursor.phase = 'inhale';
    cursor.stepIdx = 0;
    cursor.nextTime = at + hold + 0.04;
    return { kind: 'chord', time: at, rootMidi: cursor.rootMidi, notes: [0, 4, 7].map((iv) => cursor.rootMidi + iv), hold };
  }
  if (cursor.phase === 'inhale') {
    cursor.phase = 'notes';
    cursor.stepIdx = 0;
    cursor.nextTime = at + inhaleSec;
    return { kind: 'inhale', time: at, rootMidi: cursor.rootMidi, duration: inhaleSec };
  }
  if (cursor.stepIdx < pattern.length) {
    const idx = cursor.stepIdx;
    const noteMidi = cursor.rootMidi + pattern[idx];
    const hold = sustainOn ? Math.max(0.36, stepSec * 1.18) : Math.max(0.24, stepSec * 0.72);
    cursor.stepIdx++;
    cursor.nextTime = at + stepSec;
    return { kind: 'note', time: at, rootMidi: cursor.rootMidi, stepIdx: idx, noteMidi, hold, stepSec };
  }
  const prevRoot = cursor.rootMidi;
  let nextRoot = prevRoot;
  if (startMidi === endMidi) nextRoot = startMidi;
  else if (endMidi > startMidi) nextRoot = prevRoot >= endMidi ? startMidi : prevRoot + 1;
  else nextRoot = prevRoot <= endMidi ? startMidi : prevRoot - 1;
  cursor.rootMidi = nextRoot;
  cursor.phase = 'chord';
  cursor.stepIdx = 0;
  cursor.nextTime = at + stepSec * 1.25;
  return { kind: 'rest', time: at, rootMidi: nextRoot };
}

// 构建 1:1 参考站同款 25 键（15 白 + 10 黑）高颜值大钢琴键盘
function build25KeyPiano(container, startStdMidi, onNoteTrigger) {
  if (!container) return new Map();
  const keyMap = new Map();
  const endStdMidi = startStdMidi + 24;

  const whites = [];
  const blacks = [];
  for (let m = startStdMidi; m <= endStdMidi; m++) {
    if (IS_BLACK[m % 12]) {
      blacks.push({ midi: m, afterWhiteIdx: whites.length - 1 });
    } else {
      whites.push(m);
    }
  }

  // A tap must trigger just once, including on touch devices that synthesize mouse events.
  const bindKey = (btn, midi) => {
    btn.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      onNoteTrigger(midi);
    });
    btn.addEventListener('pointerenter', (event) => {
      if (event.pointerType === 'mouse' && event.buttons === 1) onNoteTrigger(midi);
    });
    btn.addEventListener('click', (event) => {
      if (event.detail === 0 || !window.PointerEvent) onNoteTrigger(midi);
    });
  };

  container.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'relative select-none h-40 sm:h-48 w-full min-w-[520px] touch-none';

  const whiteRow = document.createElement('div');
  whiteRow.className = 'flex h-full w-full gap-[2px]';
  const whitePct = 100 / whites.length;

  whites.forEach((midi) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('data-midi', String(midi));
    btn.className =
      'piano-white relative flex-1 h-full rounded-b-lg bg-[#fafbfd] hover:bg-[#e6fdf6] text-[#303949] border border-[#28303d]/25 flex flex-col justify-end items-center pb-2.5 transition-all duration-75 cursor-pointer';
    btn.innerHTML = `<span class="text-[12px] font-mono font-semibold text-[#303949] pointer-events-none">${stdMidiToVocalLabel(midi)}</span>`;
    bindKey(btn, midi);
    whiteRow.appendChild(btn);
    keyMap.set(midi, btn);
  });
  wrap.appendChild(whiteRow);

  blacks.forEach(({ midi, afterWhiteIdx }) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('data-midi', String(midi));
    const leftPct = (afterWhiteIdx + 1) * whitePct - whitePct * 0.31;
    const widthPct = whitePct * 0.62;
    btn.style.left = `${leftPct}%`;
    btn.style.width = `${widthPct}%`;
    btn.className =
      'piano-black absolute top-0 h-[60%] z-10 rounded-b-md bg-[#141a27] hover:bg-[#202936] border border-white/15 shadow-lg flex flex-col justify-end items-center pb-1.5 transition-all duration-75 cursor-pointer';
    btn.innerHTML = `<span class="text-[10px] font-mono font-semibold text-white/90 pointer-events-none">${stdMidiToVocalLabel(midi)}</span>`;
    bindKey(btn, midi);
    wrap.appendChild(btn);
    keyMap.set(midi, btn);
  });

  container.appendChild(wrap);
  return keyMap;
}

function flashKey(keyMap, midi, ms = 260) {
  const el = keyMap.get(midi);
  if (!el) return;
  el.classList.add('piano-key-active');
  clearTimeout(el.keyFlashTimer);
  el.keyFlashTimer = setTimeout(() => el.classList.remove('piano-key-active'), ms);
}

export function initPianoKeyboard({ onMatchPitch, onRecordCheckStart } = {}) {
  // ======================== 1. 独立「键盘」（1:1 复刻参考站 C1–C3 / C2–C4 / C3–C5 / C4–C6 + 跟唱测音准） ========================
  const freeContainer = document.getElementById('freePianoKeysContainer');
  const retry = document.getElementById('grandStatus');
  retry?.addEventListener('click', () => { if (!grandBank) prepareGrand(); });
  window.addEventListener('online', () => { if (!grandBank) prepareGrand(); });
  prepareGrand();
  const freePlayedEl = document.getElementById('freePianoActiveNote');
  const matchKeyBtn = document.getElementById('matchKeyPitchBtn');
  const freeRangeBtns = Array.from(document.querySelectorAll('.free-piano-range-btn'));

  let freeStartMidi = 48; // 默认 C2–C4（MIDI 48..72，与参考站完全一致）
  let lastFreeMidi = null;
  let freeKeyMap = new Map();

  const syncFreePlayedText = () => {
    const zh = isZh();
    if (lastFreeMidi === null) {
      if (freePlayedEl) freePlayedEl.textContent = zh ? '25 键 · 点击琴键听音' : '25 keys · Click a key to listen';
      matchKeyBtn?.classList.add('hidden');
      return;
    }
    const label = stdMidiToVocalLabel(lastFreeMidi);
    const hz = stdMidiToFreq(lastFreeMidi).toFixed(2);
    if (freePlayedEl) freePlayedEl.textContent = `${label} · ${hz} Hz`;
    if (matchKeyBtn) {
      matchKeyBtn.textContent = zh ? `跟唱 ${label}，测音准` : `Sing ${label} & Check Pitch`;
      matchKeyBtn.classList.remove('hidden');
    }
  };

  const playFreeKey = (midi) => {
    lastFreeMidi = midi;
    synthPianoNote(midi, 1.5);
    flashKey(freeKeyMap, midi, 260);
    syncFreePlayedText();
  };

  const renderFreePiano = () => {
    freeKeyMap = build25KeyPiano(freeContainer, freeStartMidi, playFreeKey);
    freeRangeBtns.forEach((btn) => {
      const base = Number(btn.getAttribute('data-base'));
      const active = base === freeStartMidi;
      btn.textContent = `${stdMidiToVocalLabel(base)}–${stdMidiToVocalLabel(base + 24)}`;
      btn.classList.toggle('sub-pill-active', active);
      btn.classList.toggle('bg-white/[0.03]', !active);
      btn.classList.toggle('text-zinc-300', !active);
    });
  };

  freeRangeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      stopManualKeys();
      freeStartMidi = Number(btn.getAttribute('data-base')) || 48;
      renderFreePiano();
    });
  });

  matchKeyBtn?.addEventListener('click', () => {
    if (lastFreeMidi !== null && typeof onMatchPitch === 'function') {
      stopManualKeys();
      onMatchPitch(lastFreeMidi);
    }
  });

  renderFreePiano();
  syncFreePlayedText();

  // ======================== 2. 「钢琴练声曲」（1:1 复刻参考站全部模块、高八度点与录音核对起调） ========================
  const drillPatternTabs = document.getElementById('drillPatternTabs');
  const drillScoreBar = document.getElementById('drillScoreBar');
  const drillTipEl = document.getElementById('drillTipText');
  const drillPianoContainer = document.getElementById('pianoKeysContainer');
  const drillStatusLeft = document.getElementById('drillStatusLeft');
  const drillStatusRight = document.getElementById('drillStatusRight');
  const startKeySelect = document.getElementById('vocalScaleStartKey');
  const endKeySelect = document.getElementById('vocalScaleEndKey');
  const bpmInput = document.getElementById('vocalScaleBpm');
  const bpmValEl = document.getElementById('vocalScaleBpmVal');
  const sustainCheckbox = document.getElementById('drillSustainCheckbox');
  const playToggleBtn = document.getElementById('pianoScaleBtn');
  const stopResetBtn = document.getElementById('drillStopResetBtn');
  const recordCheckBtn = document.getElementById('drillRecordCheckBtn');
  const presetBtns = Array.from(document.querySelectorAll('.scale-preset-range'));

  let selectedExIdx = 0;
  let drillStartMidi = 60;  // C3 (261.63 Hz)
  let drillKeyMap = new Map();
  let customStartMidi = 60; // C3
  let customEndMidi = 67;   // G3
  let currentBpm = Number(bpmInput?.value || 95);
  let sustainOn = sustainCheckbox ? sustainCheckbox.checked : true;

  let isPlaying = false;
  let isPaused = false;
  let timerId = null;
  let playSession = 0;
  const inhaleMs = 500;
  let curRootMidi = customStartMidi;
  let curPhase = 'chord';
  let curStepIdx = 0;
  let activeScoreStep = -1;

  const getEx = () => VOCAL_EXERCISES[selectedExIdx] || VOCAL_EXERCISES[0];
  const getGroupTotal = () => Math.abs(customEndMidi - customStartMidi) + 1;
  const getGroupIndex = (root) => Math.min(getGroupTotal(), Math.abs(root - customStartMidi) + 1);
  const getStepMs = () => Math.round(60000 / Math.max(60, Math.min(180, currentBpm)));

  // C2 (48) 到 C5 (84) 共 37 个半音（1:1 匹配参考站下拉选项）
  const populateKeySelects = () => {
    if (!startKeySelect || !endKeySelect) return;
    const opts = [];
    for (let m = 48; m <= 84; m++) {
      opts.push(`<option value="${m}">${stdMidiToVocalLabel(m)}</option>`);
    }
    const html = opts.join('');
    startKeySelect.innerHTML = html;
    endKeySelect.innerHTML = html;
    startKeySelect.value = String(customStartMidi);
    endKeySelect.value = String(customEndMidi);
  };
  populateKeySelects();

  const computeDrillKeyboardBase = (rootMidi) => {
    if (rootMidi < 60) return 48; // C2–C4
    if (rootMidi >= 72) return 72; // C4–C6
    return 60; // C3–C5
  };

  const renderDrillPiano = () => {
    drillStartMidi = computeDrillKeyboardBase(curRootMidi);
    drillKeyMap = build25KeyPiano(drillPianoContainer, drillStartMidi, (midi) => {
      synthPianoNote(midi, sustainOn ? 1.5 : 0.65, sustainOn);
      flashKey(drillKeyMap, midi, 260);
      if (drillStatusLeft) {
        const zh = isZh();
        drillStatusLeft.textContent = zh
          ? `当前调 ${stdMidiToVocalLabel(curRootMidi)} · ${stdMidiToVocalLabel(midi)} · ${stdMidiToFreq(midi).toFixed(1)} Hz`
          : `Key ${stdMidiToVocalLabel(curRootMidi)} · ${stdMidiToVocalLabel(midi)} · ${stdMidiToFreq(midi).toFixed(1)} Hz`;
      }
    });
  };

  const renderPatternTabs = () => {
    if (!drillPatternTabs) return;
    const zh = isZh();
    drillPatternTabs.innerHTML = VOCAL_EXERCISES.map((ex, idx) => {
      const active = idx === selectedExIdx;
      return `<button type="button" data-ex-idx="${idx}" class="drill-pattern-btn flex-1 py-2.5 px-3 rounded-xl border text-xs sm:text-sm font-semibold transition cursor-pointer ${
        active
          ? 'sub-pill-active'
          : 'bg-white/[0.02] hover:bg-white/[0.05] text-zinc-300 border-white/[0.08]'
      }">${zh ? ex.titleZh : ex.titleEn}</button>`;
    }).join('');

    drillPatternTabs.querySelectorAll('.drill-pattern-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedExIdx = Number(btn.getAttribute('data-ex-idx')) || 0;
        stopDrill(true);
        renderAllDrillUI();
      });
    });
  };

  const renderScoreBar = () => {
    if (!drillScoreBar) return;
    const ex = getEx();
    drillScoreBar.innerHTML = ex.steps
      .map((st, idx) => {
        const active = idx === activeScoreStep;
        return `<span class="score-step ${st.upper ? 'upper' : ''} ${active ? 'pressed' : ''}">${st.n}</span>`;
      })
      .join('');
    if (drillTipEl) {
      drillTipEl.textContent = isZh() ? ex.tipZh : ex.tipEn;
    }
  };

  const syncPresetHighlights = () => {
    presetBtns.forEach((btn) => {
      const s = Number(btn.getAttribute('data-start'));
      const e = Number(btn.getAttribute('data-end'));
      const active = s === customStartMidi && e === customEndMidi;
      btn.title = `${stdMidiToVocalLabel(s)}–${stdMidiToVocalLabel(e)}`;
      btn.classList.toggle('sub-pill-active', active);
      btn.classList.toggle('bg-white/[0.03]', !active);
      btn.classList.toggle('text-zinc-300', !active);
    });
  };

  const syncStatusAndButtons = (noteMidi = null) => {
    const zh = isZh();
    const ex = getEx();
    const maxOffset = Math.max(...ex.pattern);
    const highestNote = stdMidiToVocalLabel(curRootMidi + maxOffset);
    if (drillStatusLeft) {
      if (noteMidi !== null) {
        drillStatusLeft.textContent = zh
          ? `当前调 ${stdMidiToVocalLabel(curRootMidi)} · ${stdMidiToVocalLabel(noteMidi)} · ${stdMidiToFreq(noteMidi).toFixed(1)} Hz`
          : `Key ${stdMidiToVocalLabel(curRootMidi)} · ${stdMidiToVocalLabel(noteMidi)} · ${stdMidiToFreq(noteMidi).toFixed(1)} Hz`;
      } else if (isPaused) {
        drillStatusLeft.textContent = zh
          ? `已暂停于 ${stdMidiToVocalLabel(curRootMidi)}（点击继续）`
          : `Paused at ${stdMidiToVocalLabel(curRootMidi)} (tap Resume)`;
      } else {
        drillStatusLeft.textContent = zh
          ? `当前调 ${stdMidiToVocalLabel(curRootMidi)} · 最高音 ${highestNote}`
          : `Key ${stdMidiToVocalLabel(curRootMidi)} · Peak ${highestNote}`;
      }
    }
    if (drillStatusRight) {
      drillStatusRight.textContent = zh
        ? `${getGroupIndex(curRootMidi)} / ${getGroupTotal()} 组`
        : `Set ${getGroupIndex(curRootMidi)} / ${getGroupTotal()}`;
    }
    if (playToggleBtn) {
      if (isPlaying) {
        playToggleBtn.textContent = zh ? '暂停' : 'Pause';
      } else if (isPaused) {
        playToggleBtn.textContent = zh ? '▶ 继续' : '▶ Resume';
      } else {
        playToggleBtn.textContent = zh ? '▶ 播放' : '▶ Play';
      }
    }
    if (stopResetBtn) {
      stopResetBtn.disabled = !isPlaying && !isPaused;
    }
  };

  const activeScaleOscs = new Set();
  const uiQueue = [];
  let drillWakeHeld = false;

  const updateScaleMediaSession = (state) => {
    const zh = isZh();
    const ex = getEx();
    if (state === 'none') {
      clearMediaSession();
      return;
    }
    setMediaSession(
      {
        title: `${zh ? ex.titleZh : ex.titleEn} · ${stdMidiToVocalLabel(curRootMidi)}`,
        artist: zh ? 'VocoFix 钢琴练声曲' : 'VocoFix Piano Scales',
        album: `${getGroupIndex(curRootMidi)} / ${getGroupTotal()}`,
        state,
      },
      {
        play: () => { if (!isPlaying) startOrPauseDrill(); },
        pause: () => { if (isPlaying) stopDrill(false); },
        stop: () => stopDrill(true),
        previoustrack: () => shiftActiveRoot(-1),
        nexttrack: () => shiftActiveRoot(1),
      }
    );
  };

  const shiftActiveRoot = (dir) => {
    const lo = Math.min(customStartMidi, customEndMidi);
    const hi = Math.max(customStartMidi, customEndMidi);
    const step = customEndMidi >= customStartMidi ? dir : -dir;
    curRootMidi = Math.max(lo, Math.min(hi, curRootMidi + step));
    curPhase = 'chord';
    curStepIdx = 0;
    if (isPlaying) {
      stopDrill(false);
      startOrPauseDrill();
    } else {
      renderDrillPiano();
      syncStatusAndButtons();
    }
  };

  const stopDrill = (resetToStart = true) => {
    playSession++;
    clearInterval(timerId);
    timerId = null;
    uiQueue.length = 0;
    for (const osc of activeScaleOscs) {
      try { osc.stop(); } catch {}
    }
    activeScaleOscs.clear();
    if (drillWakeHeld) {
      drillWakeHeld = false;
      releaseWakeLock();
    }
    isPlaying = false;
    if (resetToStart) {
      isPaused = false;
      curRootMidi = customStartMidi;
      curPhase = 'chord';
      curStepIdx = 0;
      activeScoreStep = -1;
      updateScaleMediaSession('none');
    } else {
      isPaused = true;
      updateScaleMediaSession('paused');
    }
    renderScoreBar();
    syncStatusAndButtons();
  };

  const startOrPauseDrill = async () => {
    if (isPlaying) {
      stopDrill(false);
      return;
    }

    if (!isPaused) {
      curRootMidi = customStartMidi;
      curPhase = 'chord';
      curStepIdx = 0;
    }
    isPlaying = true;
    isPaused = false;
    const session = ++playSession;
    renderDrillPiano();
    syncStatusAndButtons();

    const ctx = ensureAudioCtx();
    if (ctx.state !== 'running') {
      try { await ctx.resume(); } catch {}
    }
    if (!isPlaying || session !== playSession) return;

    drillWakeHeld = true;
    holdWakeLock();
    updateScaleMediaSession('playing');

    const cursor = {
      rootMidi: curRootMidi,
      phase: curPhase,
      stepIdx: curStepIdx,
      nextTime: ctx.currentTime + 0.02,
    };

    const flushVisualQueue = () => {
      const now = ctx.currentTime;
      while (uiQueue.length && uiQueue[0].time <= now + 0.012) {
        const evt = uiQueue.shift();
        curRootMidi = evt.nextRootState.rootMidi;
        curPhase = evt.nextRootState.phase;
        curStepIdx = evt.nextRootState.stepIdx;
        evt.apply();
      }
    };

    const pumpScaleClock = () => {
      if (!isPlaying || session !== playSession) return;
      const ex = getEx();
      if (cursor.nextTime < ctx.currentTime - 0.08) {
        cursor.nextTime = ctx.currentTime + 0.015;
      }
      while (cursor.nextTime < ctx.currentTime + 0.11) {
        const evt = stepScaleCursor(
          cursor,
          ex.pattern,
          customStartMidi,
          customEndMidi,
          currentBpm,
          sustainOn,
          inhaleMs / 1000
        );
        const snapshot = { rootMidi: cursor.rootMidi, phase: cursor.phase, stepIdx: cursor.stepIdx };
        if (evt.kind === 'chord') {
          evt.notes.forEach((m) => schedulePianoVoice(ctx, m, evt.time, evt.hold, true, activeScaleOscs));
          uiQueue.push({
            time: evt.time,
            nextRootState: { rootMidi: evt.rootMidi, phase: 'inhale', stepIdx: 0 },
            apply: () => {
              const desiredBase = computeDrillKeyboardBase(evt.rootMidi);
              if (desiredBase !== drillStartMidi) renderDrillPiano();
              activeScoreStep = -1;
              renderScoreBar();
              const stepMs = getStepMs();
              evt.notes.forEach((m) => flashKey(drillKeyMap, m, Math.min(420, stepMs)));
              syncStatusAndButtons(evt.rootMidi);
              updateScaleMediaSession('playing');
            },
          });
        } else if (evt.kind === 'inhale') {
          uiQueue.push({
            time: evt.time,
            nextRootState: { rootMidi: evt.rootMidi, phase: 'notes', stepIdx: 0 },
            apply: () => {
              if (drillStatusLeft) drillStatusLeft.textContent = isZh() ? '吸气 · 0.5 秒' : 'Inhale · 0.5 s';
            },
          });
        } else if (evt.kind === 'note') {
          schedulePianoVoice(ctx, evt.noteMidi, evt.time, evt.hold, false, activeScaleOscs);
          uiQueue.push({
            time: evt.time,
            nextRootState: snapshot,
            apply: () => {
              const desiredBase = computeDrillKeyboardBase(evt.rootMidi);
              if (desiredBase !== drillStartMidi) renderDrillPiano();
              activeScoreStep = evt.stepIdx;
              renderScoreBar();
              flashKey(drillKeyMap, evt.noteMidi, Math.max(180, Math.round(evt.stepSec * 1000) - 40));
              syncStatusAndButtons(evt.noteMidi);
            },
          });
        } else if (evt.kind === 'rest') {
          uiQueue.push({
            time: evt.time,
            nextRootState: snapshot,
            apply: () => {
              activeScoreStep = -1;
              renderScoreBar();
              syncStatusAndButtons();
            },
          });
        }
      }
      flushVisualQueue();
    };

    pumpScaleClock();
    timerId = setInterval(pumpScaleClock, 25);
  };

  startKeySelect?.addEventListener('change', () => {
    customStartMidi = Number(startKeySelect.value) || 60;
    stopDrill(true);
    renderDrillPiano();
    syncPresetHighlights();
    syncStatusAndButtons();
  });

  endKeySelect?.addEventListener('change', () => {
    customEndMidi = Number(endKeySelect.value) || 67;
    stopDrill(true);
    syncPresetHighlights();
    syncStatusAndButtons();
  });

  presetBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      customStartMidi = Number(btn.getAttribute('data-start')) || 60;
      customEndMidi = Number(btn.getAttribute('data-end')) || 67;
      if (startKeySelect) startKeySelect.value = String(customStartMidi);
      if (endKeySelect) endKeySelect.value = String(customEndMidi);
      stopDrill(true);
      renderDrillPiano();
      syncPresetHighlights();
      syncStatusAndButtons();
    });
  });

  bpmInput?.addEventListener('input', () => {
    currentBpm = Number(bpmInput.value) || 95;
    if (bpmValEl) bpmValEl.textContent = `${currentBpm} BPM`;
  });

  sustainCheckbox?.addEventListener('change', () => {
    sustainOn = Boolean(sustainCheckbox.checked);
  });

  playToggleBtn?.addEventListener('click', startOrPauseDrill);
  stopResetBtn?.addEventListener('click', () => stopDrill(true));
  recordCheckBtn?.addEventListener('click', () => {
    stopDrill(false);
    if (typeof onRecordCheckStart === 'function') {
      onRecordCheckStart(curRootMidi);
    }
  });

  const renderAllDrillUI = () => {
    renderPatternTabs();
    renderScoreBar();
    renderDrillPiano();
    syncPresetHighlights();
    syncStatusAndButtons();
  };
  renderAllDrillUI();

  return {
    stopAll() {
      stopManualKeys();
      stopDrill(false);
    },
    syncLang() {
      renderFreePiano();
      syncFreePlayedText();
      populateKeySelects();
      renderPatternTabs();
      renderScoreBar();
      renderDrillPiano();
      syncPresetHighlights();
      syncStatusAndButtons();
    },
  };
}
