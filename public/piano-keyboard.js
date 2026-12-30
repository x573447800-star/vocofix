import { mobilePlayback, instrumentOutput, instrumentTap } from './practice-audio.js?v=162';
import { ensureAudioSession, holdWakeLock, releaseWakeLock, setMediaSession, clearMediaSession, getMic, micHint, resumeMic, resumePlaybackContext, closeAudioContext } from './mic.js?v=178';
// VocoFix v151 — 专业多音色钢琴键盘 & 双时钟练声曲引擎：
// 1. 4 款差异鲜明的声乐钢琴音色：原声大钢琴 / 暖音毡琴 / 明亮舞台钢 / 温暖电钢（Rhodes），键盘与练声曲全站共享
// 2. 独立「键盘」：4 档音域 + 25 键 + 真钢琴物理延音踏板开关（支持空格键实时踩踏，松踏板 110ms 自然制音）+ 跟唱测音准
// 3. 「钢琴练声曲」：五度/八度/八度高音/十二度 + 高八度圆点(.upper)实时简谱追光条 + 双时钟硬件前瞻排程（同步使用所选真钢琴/电钢音色）
import { isZh } from './i18n.js?v=199';

const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const IS_BLACK = [false, true, false, true, false, false, true, false, true, false, true, false];

// 4 款专业声乐钢琴音色预设（键盘 & 练声曲双向联动）
export const PIANO_TONES = [
  { id:'grand', nameZh:'原声大钢琴', nameEn:'Acoustic Grand', tagZh:'真实采样', tagEn:'Real Samples', usesSample:true },
  { id:'guitar', nameZh:'吉他', nameEn:'Guitar', tagZh:'模拟拨弦', tagEn:'Modeled plucked strings', usesSample:false },
  { id:'ukulele', nameZh:'尤克里里', nameEn:'Ukulele', tagZh:'模拟尼龙弦', tagEn:'Modeled nylon strings', usesSample:false },
  { id:'violin', nameZh:'小提琴', nameEn:'Violin', tagZh:'模拟弓弦', tagEn:'Modeled bowed string', usesSample:false },
  { id:'epiano', nameZh:'电钢琴', nameEn:'Electric piano', tagZh:'模拟电钢', tagEn:'Modeled electric piano', usesSample:false },
];
// 保留旧音色的内部 DSP 兼容；旧 felt/bright 偏好迁移为钢琴。
const VALID_TONE_IDS = new Set([...PIANO_TONES.map(t=>t.id),'felt','bright','stage']);
const SAMPLE_TONES = new Set(['grand','felt','bright']);
// v196：恢复大钢琴使用 Salamander 真实采样（保留 'stage' 分支供兼容调用）。
export const playbackTone=tone=>tone;
function loadSavedTone() {
  try {
    const saved = globalThis.localStorage?.getItem('vc_piano_tone');
    if (PIANO_TONES.some(t=>t.id===saved)) return saved;
  } catch {}
  return 'grand';
}
function loadSavedSustain() {
  try {
    return globalThis.localStorage?.getItem('vc_piano_sustain') === '1';
  } catch {
    return false;
  }
}

let activePianoTone = loadSavedTone();

export function getToneMeta(toneId = activePianoTone) {
  return PIANO_TONES.find((t) => t.id === toneId) || PIANO_TONES[0];
}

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
let scaleRecSession = false; // 跟琴录音期间保持“边放边录”音频会话，避免 iOS 切回纯播放导致麦克风断开
function ensureAudioCtx() {
  ensureAudioSession(scaleRecSession ? 'play-and-record' : 'playback');
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    try { sharedAudioCtx = new Ctor({ latencyHint: 'interactive' }); }
    catch { sharedAudioCtx = new Ctor(); }
  }
  return sharedAudioCtx;
}

// 兜底合成器（仅在首次加载采样尚未完成且非电钢时启用，按音色调整滤波器明暗度）
function scheduleFallbackVoice(ctx, stdMidi, startAt, holdSec = 1.4, chord = false, activeVoices = null, tone = activePianoTone) {
  const start = Math.max(ctx.currentTime, startAt);
  const freq = stdMidiToFreq(stdMidi);
  const masterGain = ctx.createGain();
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  const startCut = tone === 'felt' ? Math.min(2400, freq * 3.8) : tone === 'bright' ? Math.min(9500, freq * 11) : Math.min(7500, freq * 8);
  const endCut = tone === 'felt' ? Math.max(550, freq * 1.6) : tone === 'bright' ? Math.max(1400, freq * 3.4) : Math.max(900, freq * 2.2);
  filter.frequency.setValueAtTime(startCut, start);
  filter.frequency.exponentialRampToValueAtTime(endCut, start + holdSec * 0.72);

  const attackSec = tone === 'felt' ? 0.018 : 0.008;
  masterGain.gain.setValueAtTime(0.0001, start);
  if (mobilePlayback) {
    const level = chord ? 0.54 : 1;
    masterGain.gain.linearRampToValueAtTime(0.84 * level, start + attackSec);
    masterGain.gain.exponentialRampToValueAtTime(0.50 * level, start + Math.min(0.16, holdSec * 0.38));
    masterGain.gain.exponentialRampToValueAtTime(0.18 * level, start + holdSec * 0.73);
  } else {
    const level = chord ? 0.65 : 1;
    masterGain.gain.linearRampToValueAtTime(0.46 * level, start + attackSec);
    masterGain.gain.exponentialRampToValueAtTime(0.22 * level, start + 0.16);
  }
  masterGain.gain.exponentialRampToValueAtTime(0.0008, start + holdSec);

  const oscs = [];
  const partials = tone === 'bright'
    ? [{ mult: 1, type: 'triangle', gain: 0.66 }, { mult: 2, type: 'sine', gain: 0.34 }, { mult: 3, type: 'sine', gain: 0.17 }, { mult: 4, type: 'sine', gain: 0.09 }]
    : tone === 'felt'
      ? [{ mult: 1, type: 'sine', gain: 0.82 }, { mult: 2, type: 'sine', gain: 0.18 }, { mult: 3, type: 'sine', gain: 0.04 }]
      : [{ mult: 1, type: 'triangle', gain: 0.72 }, { mult: 2, type: 'sine', gain: 0.28 }, { mult: 3, type: 'sine', gain: 0.11 }, { mult: 4, type: 'sine', gain: 0.05 }];

  const handle = {
    stopSmooth(now) {
      try {
        masterGain.gain.cancelScheduledValues(now);
        masterGain.gain.setValueAtTime(Math.max(0.0001, masterGain.gain.value || 0.01), now);
        masterGain.gain.linearRampToValueAtTime(0.0001, now + 0.025);
        oscs.forEach((o) => { try { o.stop(now + 0.03); } catch {} });
      } catch {}
    },
  };
  if (activeVoices) activeVoices.add(handle);

  partials.forEach((p, idx) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = p.type;
    osc.frequency.setValueAtTime(freq * p.mult, start);
    g.gain.value = p.gain * (mobilePlayback && freq < 280 && p.mult > 1 ? 1.22 : 1);
    osc.connect(g).connect(filter);
    oscs.push(osc);
    if (idx === 0) {
      osc.onended = () => { if (activeVoices) activeVoices.delete(handle); };
    }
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
    output.gain.value = 3;
    output.connect(ctx.destination);
    keyboardBuses.set(ctx, {
      output, notes: new Map(), voices: new Set(), from: 3, to: 3, t0: 0, t1: 0,
    });
  }
  return keyboardBuses.get(ctx);
}

// Salamander Grand Piano v3 by Alexander Holm (CC BY 3.0).
// See piano-credits.txt for the source, license and changes to the excerpts.
let grandBank = null, grandLoad = null, grandLoadState = 'idle'; // 'idle' | 'loading' | 'ready' | 'failed'
let onGrandStateChange = null;

function notifyGrandState() {
  if (typeof onGrandStateChange === 'function') onGrandStateChange();
}

function prepareGrand() {
  if (grandLoad) return grandLoad;
  grandLoadState = 'loading';
  notifyGrandState();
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
      while (onset < buffer.length && Math.max(Math.abs(left[onset]), Math.abs(right[onset])) < peak * 0.028) onset++;
      const start = Math.max(1, onset - Math.round(0.004 * buffer.sampleRate));
      bank.set(root, { left, right, start, cents, rate: buffer.sampleRate });
    }
    grandBank = bank;
    grandLoadState = 'ready';
    notifyGrandState();
  })().catch(() => {
    grandLoad = null;
    grandLoadState = 'failed';
    notifyGrandState();
  });
  return grandLoad;
}

// 核心离线多音色波形渲染器（零实时 CPU 抖动，同时支持纯函数自动化声学测试）
// 返回 { left, right, remaining }（立体声 Float32Array + 每 256 采样包络峰值预测数组）
export function synthesizePianoPCM(rate, midi, duration, tone = 'grand', rawSample = null, mobile = false) {
  const safeTone = VALID_TONE_IDS.has(tone) ? tone : 'grand';
  const freq = stdMidiToFreq(midi);

  // 仅用于现有基本练声及键盘单音：拨弦/弓弦的带限音色包络，保持原有频率。
  if(['guitar','ukulele','violin'].includes(safeTone)){
    const length=Math.max(64,Math.ceil(rate*Math.min(2.8,Math.max(.24,duration))));
    const left=new Float32Array(length),right=new Float32Array(length);
    const bowed=safeTone==='violin',uke=safeTone==='ukulele';
    const harmonic=Math.max(1,Math.min(bowed?12:uke?6:9,Math.floor(rate*.44/freq)));
    const attack=Math.max(1,rate*(bowed?.018:uke?.003:.006)),fade=Math.max(1,Math.min(rate*.15,length*.22));
    let peak=0;
    for(let i=0;i<length;i++){
      const t=i/rate,ph=2*Math.PI*freq*t;
      const edge=Math.min(1,i/attack,(length-1-i)/fade);
      const win=.5-.5*Math.cos(Math.PI*Math.max(0,edge));
      let value=0;
      for(let h=1;h<=harmonic;h++){
        const weight=bowed?1/h**1.1:(uke?Math.exp(-.40*(h-1)):Math.exp(-.23*(h-1)))*(h%3===0?.6:1);
        const env=bowed?Math.min(1,.74+.26*t/.09):Math.exp(-t*(uke?2.7+h*.95:1.35+h*.59));
        value+=Math.sin(ph*h)*weight*env;
      }
      const v=Math.tanh(value*.82)*win;
      left[i]=v;right[i]=v;peak=Math.max(peak,Math.abs(v));
    }
    const scale=(mobile?.61:.47)/Math.max(.0001,peak),remaining=new Float32Array(Math.ceil(length/256));
    let bound=0;
    for(let i=length-1;i>=0;i--){left[i]*=scale;right[i]*=scale;bound=Math.max(bound,Math.abs(left[i]),Math.abs(right[i]));if((i&255)===0)remaining[i>>8]=bound}
    return {left,right,remaining};
  }

  // 1. 温暖电钢（经典 Rhodes 音叉物理建模：0 延迟、不依赖采样，自带清脆音栓钟声 + 柔和立体声摇摆）
  if (safeTone === 'epiano' || safeTone === 'stage') {
    const stage = safeTone === 'stage';
    const length = Math.max(64, Math.ceil(rate * Math.min(2.8, Math.max(0.35, duration))));
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    const w1 = (2 * Math.PI * freq) / rate;
    const bellMult = freq < 420 ? 7 : freq < 840 ? 5 : 3;
    const wBell = bellMult * freq < rate * 0.44 ? w1 * bellMult : 0;
    const wTrem = (2 * Math.PI * 4.6) / rate;
    const tremDepth = stage ? (mobile ? 0.028 : 0.045) : (mobile ? 0.075 : 0.15);
    const attack = Math.max(1, (stage ? 0.009 : 0.0055) * rate);
    const fade = Math.max(1, Math.min(0.45, duration * 0.30) * rate);
    const bodyDecay = Math.exp(-(stage ? (duration > 1.8 ? 0.78 : 1.04) : (duration > 1.8 ? 1.15 : 1.75)) / rate);
    const harm2Decay = Math.exp(-(stage ? 1.55 : 2.35) / rate);
    const bellDecay = Math.exp(-18.5 / rate);

    let env1 = 1;
    let env2 = 1;
    let envBell = 1;
    let peak = 0;

    for (let i = 0; i < length; i++) {
      const ph = w1 * i;
      const body = Math.sin(ph)
        + (2*freq<rate*.44 ? (stage ? .40 : .27)*env2*Math.sin(2*ph) : 0)
        + (3*freq<rate*.44 ? (stage ? .12 : .075)*env2*env2*Math.sin(3*ph) : 0);
      const bell = wBell > 0 ? (stage ? 0.18 : 0.23) * envBell * Math.sin(wBell * i) : 0;
      const edge = Math.min(i / attack, (length - 1 - i) / fade);
      const win = edge >= 1 ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * edge);
      // 模拟电子管温暖软饱和
      const mono = Math.tanh((body + bell) * env1 * (stage ? 0.83 : 1.08)) * win;
      const trem = Math.sin(wTrem * i) * tremDepth;
      const l = mono * (1 + trem);
      const r = mono * (1 - trem);
      left[i] = l;
      right[i] = r;
      peak = Math.max(peak, Math.abs(l), Math.abs(r));
      env1 *= bodyDecay;
      env2 *= harm2Decay;
      envBell *= bellDecay;
    }

    const scale = (stage ? (mobile ? .73 : .57) : (mobile ? .62 : .47)) / Math.max(0.0001, peak);
    const remaining = new Float32Array(Math.ceil(length / 256));
    let bound = 0;
    for (let i = length - 1; i >= 0; i--) {
      left[i] *= scale;
      right[i] *= scale;
      bound = Math.max(bound, Math.abs(left[i]), Math.abs(right[i]));
      if ((i & 255) === 0) remaining[i >> 8] = bound;
    }
    return { left, right, remaining };
  }

  // 2. 基于 Salamander 真实大钢琴采样的 3 款原声钢琴音色（grand 原声 / felt 暖音毡琴 / bright 明亮舞台钢）
  if (rawSample) {
    const step = (rawSample.rate / rate) * 2 ** ((midi - rawSample.root - rawSample.cents / 100) / 12);
    const maxLen = Math.floor((rawSample.left.length - 3 - rawSample.start) / step);
    const length = Math.max(64, Math.min(Math.round(duration * rate), maxLen));
    const left = new Float32Array(length);
    const right = new Float32Array(length);

    const attackSec = safeTone === 'felt' ? 0.018 : safeTone === 'bright' ? 0.0022 : 0.0022;
    const attackSamples = Math.max(1, attackSec * rate);
    const fade = Math.max(1, Math.min(0.50, duration * 0.30) * rate);
    const sideWidth = safeTone === 'felt'
      ? (mobile ? 0.16 : 0.24)
      : safeTone === 'bright'
        ? (mobile ? 0.36 : 0.54)
        : (mobile ? 0.34 : 0.48);

    const interpolate = (a, i, t) => {
      const p = a[i - 1], q = a[i], r = a[i + 1], s = a[i + 2];
      return q + 0.5 * t * (r - p + t * (2 * p - 5 * q + 4 * r - s + t * (3 * (q - r) + s - p)));
    };

    // 音色 DSP 滤波参数
    // felt: 2 阶柔和羊毛毡低通（随音高自适应 950–1850 Hz）+ 温暖中低频箱体厚度
    const feltFc = Math.min(1850, Math.max(950, freq * 3.1));
    const feltAlpha = 1 - Math.exp((-2 * Math.PI * feltFc) / rate);
    const warmFc = 340;
    const warmAlpha = 1 - Math.exp((-2 * Math.PI * warmFc) / rate);
    // grand: Steinway 录音室大钢琴调校（260 Hz 琴体木质厚度 + 1.45 kHz 清透琴弦泛音 + 4.2 kHz 击弦空气感 + 轻柔短厅早反射）
    const grandLoAlpha = 1 - Math.exp((-2 * Math.PI * 260) / rate);
    const grandMidAlpha = 1 - Math.exp((-2 * Math.PI * 1450) / rate);
    const grandAirAlpha = 1 - Math.exp((-2 * Math.PI * 4200) / rate);
    const hammerDecay = Math.exp(-13.5 / rate);
    // bright: 流行舞台亮音三角钢（轻切低频浑浊 + 1250 Hz 以上高频泛音显著提亮 + 清脆击弦瞬态）
    const brightSplitAlpha = 1 - Math.exp((-2 * Math.PI * 1250) / rate);
    const transientDecay = Math.exp(-10.5 / rate);

    let f1L = 0, f2L = 0, f1R = 0, f2R = 0;
    let wL = 0, wR = 0;
    let gLoL = 0, gLoR = 0, gMidL = 0, gMidR = 0, gAirL = 0, gAirR = 0, hammerEnv = 1;
    let bLpL = 0, bLpR = 0, trEnv = 1;
    let peak = 0;

    for (let i = 0; i < length; i++) {
      const pos = rawSample.start + i * step;
      const k = Math.floor(pos);
      const frac = pos - k;
      let l = interpolate(rawSample.left, k, frac);
      let r = interpolate(rawSample.right, k, frac);

      if (safeTone === 'felt') {
        f1L += feltAlpha * (l - f1L);
        f2L += feltAlpha * (f1L - f2L);
        f1R += feltAlpha * (r - f1R);
        f2R += feltAlpha * (f1R - f2R);
        wL += warmAlpha * (f2L - wL);
        wR += warmAlpha * (f2R - wR);
        l = f2L + wL * 0.24;
        r = f2R + wR * 0.24;
      } else if (safeTone === 'bright') {
        bLpL += brightSplitAlpha * (l - bLpL);
        bLpR += brightSplitAlpha * (r - bLpR);
        const hiL = l - bLpL;
        const hiR = r - bLpR;
        const boost = 1.65 + 0.90 * trEnv;
        l = bLpL * 0.84 + hiL * (1 + boost);
        r = bLpR * 0.84 + hiR * (1 + boost);
        trEnv *= transientDecay;
      } else {
        gLoL += grandLoAlpha * (l - gLoL);
        gLoR += grandLoAlpha * (r - gLoR);
        gMidL += grandMidAlpha * (l - gMidL);
        gMidR += grandMidAlpha * (r - gMidR);
        gAirL += grandAirAlpha * (l - gAirL);
        gAirR += grandAirAlpha * (r - gAirR);
        const hiL = l - gMidL, hiR = r - gMidR;
        const sparkL = l - gAirL, sparkR = r - gAirR;
        const presence = 0.56 + 0.40 * hammerEnv;
        const air = 0.24 + 0.24 * hammerEnv;
        l = l + gLoL * 0.14 + hiL * presence + sparkL * air;
        r = r + gLoR * 0.14 + hiR * presence + sparkR * air;
        hammerEnv *= hammerDecay;
      }

      const mid = (l + r) * 0.5;
      const side = (l - r) * sideWidth;
      const edge = Math.min(i / attackSamples, (length - 1 - i) / fade);
      const win = edge >= 1 ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * edge);
      const outL = (mid + side) * win;
      const outR = (mid - side) * win;
      left[i] = outL;
      right[i] = outR;
      peak = Math.max(peak, Math.abs(outL), Math.abs(outR));
    }

    // 原声大钢琴叠加轻柔录音室短厅立体声早反射（保留清晰颗粒感，带来自然木质厅堂呼吸）
    if (safeTone === 'grand' && length > 512) {
      const dryL = left.slice(), dryR = right.slice();
      const rScale = rate / 44100;
      const tapsL = [[479, 0.068], [1031, 0.054], [1789, 0.040], [2837, 0.028], [4219, 0.018], [6133, 0.010]]
        .map(([d, g]) => [Math.max(1, Math.round(d * rScale)), g]);
      const tapsR = [[587, 0.065], [1187, 0.051], [1993, 0.038], [3121, 0.026], [4637, 0.016], [6551, 0.009]]
        .map(([d, g]) => [Math.max(1, Math.round(d * rScale)), g]);
      const rvAlpha = 1 - Math.exp((-2 * Math.PI * 3600) / rate);
      const endFade = Math.max(16, Math.min(Math.round(0.02 * rate), length >> 2));
      let rvL = 0, rvR = 0;
      peak = 0;
      for (let i = 0; i < length; i++) {
        let wL = 0, wR = 0;
        for (const [d, g] of tapsL) if (i >= d) wL += dryL[i - d] * g + dryR[i - d] * (g * 0.35);
        for (const [d, g] of tapsR) if (i >= d) wR += dryR[i - d] * g + dryL[i - d] * (g * 0.35);
        rvL += rvAlpha * (wL - rvL);
        rvR += rvAlpha * (wR - rvR);
        const tailWin = i >= length - endFade ? (length - 1 - i) / endFade : 1;
        const outL = (dryL[i] + rvL) * tailWin;
        const outR = (dryR[i] + rvR) * tailWin;
        left[i] = outL;
        right[i] = outR;
        peak = Math.max(peak, Math.abs(outL), Math.abs(outR));
      }
    }

    const baseGain = safeTone === 'felt' ? (mobile ? 0.62 : 0.46) : (mobile ? 0.65 : 0.49);
    const gain = baseGain / Math.max(0.0001, peak);
    const remaining = new Float32Array(Math.ceil(length / 256));
    let bound = 0;
    for (let i = length - 1; i >= 0; i--) {
      left[i] *= gain;
      right[i] *= gain;
      bound = Math.max(bound, Math.abs(left[i]), Math.abs(right[i]));
      if ((i & 255) === 0) remaining[i >> 8] = bound;
    }
    return { left, right, remaining };
  }

  // 3. 离线/加载中无采样时的多音色物理合成兜底（依然精准区分 grand / felt / bright）
  const length = Math.max(64, Math.ceil(rate * duration));
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  const phase = (Math.PI * 2 * freq) / rate;
  const second = safeTone === 'felt' ? 0.16 : safeTone === 'bright' ? 0.46 : (freq < 175 ? 0.48 : freq < 700 ? 0.35 : 0.21);
  const third = safeTone === 'felt' ? 0.03 : safeTone === 'bright' ? 0.22 : (freq < 700 ? 0.12 : 0.065);
  const fourth = 4 * freq < rate * 0.45 ? (safeTone === 'felt' ? 0 : safeTone === 'bright' ? 0.11 : 0.044) : 0;
  const attack = (safeTone === 'felt' ? 0.022 : safeTone === 'bright' ? 0.006 : 0.013) * rate;
  const fade = Math.min(0.24, duration / 3) * rate;
  const decay = Math.exp(-(duration < 1 ? 3.4 : duration > 1.8 ? 1.4 : 2.35) / rate);
  const damp = Math.exp(-(safeTone === 'felt' ? 4.4 : safeTone === 'bright' ? 1.6 : 2.8) / rate);

  let env = 1, brightness = 1, peak = 0;
  for (let i = 0; i < length; i++) {
    const x = phase * i, s = Math.sin(x), c = Math.cos(x);
    const s2 = 2 * s * c, s3 = 2 * c * s2 - s, s4 = 2 * c * s3 - s2;
    const edge = Math.min(i / attack, (length - 1 - i) / fade);
    const win = edge < 1 ? 0.5 - 0.5 * Math.cos(Math.PI * edge) : 1;
    const val = win * env * (s + brightness * (second * s2 + brightness * (third * s3 + brightness * fourth * s4)));
    left[i] = val;
    right[i] = val;
    peak = Math.max(peak, Math.abs(val));
    env *= decay;
    brightness *= damp;
  }
  const remaining = new Float32Array(Math.ceil(length / 256));
  const scale = (mobile ? 0.54 : 0.38) / Math.max(0.0001, peak);
  let bound = 0;
  for (let i = length - 1; i >= 0; i--) {
    left[i] *= scale;
    right[i] *= scale;
    bound = Math.max(bound, Math.abs(left[i]), Math.abs(right[i]));
    if ((i & 255) === 0) remaining[i >> 8] = bound;
  }
  return { left, right, remaining };
}

// 增强手动键盘响度：按短时包络平滑压住强峰值，保留弱音的 2 倍额外增益空间。
// 左右声道使用同一增益，避免改变立体声位置或硬削波；重新计算和弦保护用的剩余峰值。
export function prepareLouderManualPCM(pcm) {
  const {left, right} = pcm, block = 256, n = left.length;
  const count = Math.ceil(n / block), peaks = new Float32Array(count);
  for (let i = 0; i < n; i++) {
    const b = i >> 8;
    peaks[b] = Math.max(peaks[b], Math.abs(left[i]), Math.abs(right[i]));
  }
  const gains = new Float32Array(count);
  for (let b = 0; b < count; b++) {
    const peak = Math.max(peaks[b], peaks[b-1] || 0, peaks[b+1] || 0);
    gains[b] = Math.min(1, 0.32 / Math.max(1e-6, peak));
  }
  for (let i = 0; i < n; i++) {
    const b = i >> 8, t = (i & 255) / block;
    // 两个相邻目标值均受当前区块峰值约束，线性渐变避免突变。
    const g = gains[b] + ((gains[b+1] ?? gains[b]) - gains[b]) * t;
    left[i] *= g; right[i] *= g;
  }
  const remaining = new Float32Array(count);
  let bound = 0;
  for (let i = n - 1; i >= 0; i--) {
    bound = Math.max(bound, Math.abs(left[i]), Math.abs(right[i]));
    if ((i & 255) === 0) remaining[i >> 8] = bound;
  }
  return {left,right,remaining};
}
function keySample(ctx, bus, midi, duration, tone = activePianoTone) {
  const safeTone = playbackTone(VALID_TONE_IDS.has(tone) ? tone : 'grand');
  const useSample = SAMPLE_TONES.has(safeTone) && grandBank && midi >= 36 && midi <= 96;
  const durKey = Number(duration).toFixed(2);
  const id = `${safeTone}/${useSample ? 's' : 'b'}/${midi}/${durKey}`;
  if (bus.notes.has(id)) return bus.notes.get(id);
  if (bus.notes.size >= 36) bus.notes.delete(bus.notes.keys().next().value);

  let rawSample = null;
  if (useSample) {
    const root = Math.round(midi / 3) * 3;
    const raw = grandBank.get(root);
    if (raw) rawSample = { ...raw, root };
  }

  const pcm = prepareLouderManualPCM(synthesizePianoPCM(ctx.sampleRate, midi, duration, safeTone, rawSample, mobilePlayback));
  const buffer = ctx.createBuffer(2, pcm.left.length, ctx.sampleRate);
  buffer.getChannelData(0).set(pcm.left);
  buffer.getChannelData(1).set(pcm.right);
  const note = { buffer, remaining: pcm.remaining };
  bus.notes.set(id, note);
  return note;
}

function fadeKey(voice, now, fade = 0.022) {
  if (!voice || voice.releasing) return;
  voice.releasing = true;
  try {
    voice.gate.gain.cancelScheduledValues(now);
    voice.gate.gain.setValueAtTime(1, now);
    voice.gate.gain.linearRampToValueAtTime(0, now + fade);
    voice.source.stop(now + fade + 0.006);
  } catch {}
}

// 延音踏板松开：像真钢琴制音毡温柔落弦一样，将正在延响的余音在 110ms 内丝滑收静
export function releaseSustainedVoices(bus, now, fadeSec = 0.11) {
  if (!bus) return 0;
  let released = 0;
  for (const v of bus.voices) {
    if (!v.releasing && v.sustained) {
      fadeKey(v, now, fadeSec);
      released++;
    }
  }
  return released;
}

function releaseSustainedKeys() {
  if (!sharedAudioCtx) return;
  const bus = keyboardBuses.get(sharedAudioCtx);
  if (bus) releaseSustainedVoices(bus, sharedAudioCtx.currentTime, 0.11);
}

function stopManualKeys() {
  keyboardEpoch++;
  const bus = keyboardBuses.get(sharedAudioCtx);
  if (bus) for (const v of bus.voices) fadeKey(v, sharedAudioCtx.currentTime);
}

// 手动键盘在上一版 1.5 倍目标增益基础上翻倍，和弦叠加时仍以峰值保护为先。
export function manualKeyboardGain(bound) {
  return Math.min(3, 0.96 / Math.max(0.1, Number(bound) || 0));
}
export function playManualKey(ctx, midi, duration, sustain = false, tone = activePianoTone) {
  const bus = keyboardBus(ctx);
  const playDur = sustain ? Math.max(2.55, duration) : Math.max(0.6, duration);
  const { buffer, remaining } = keySample(ctx, bus, midi, playDur, tone);
  const source = ctx.createBufferSource();
  const gate = ctx.createGain();
  source.buffer = buffer;
  source.connect(gate).connect(bus.output);
  const now = ctx.currentTime;
  const start = now + 0.008;
  const maxPolyphony = sustain ? 12 : 8;

  let bound = remaining[0], count = 0, oldest;
  for (const v of bus.voices) {
    if (v.midi === midi) {
      fadeKey(v, now, 0.025);
    } else if (!sustain && start - v.start > 0.11) {
      // 非延音态：单音/和弦干净利落，弹下新音时前音 65ms 平滑制音
      fadeKey(v, now, 0.065);
    }
    if (!v.releasing) {
      if (!oldest) oldest = v;
      count++;
    }
    const block = Math.max(0, Math.floor((now - v.start) * ctx.sampleRate / 256));
    bound += v.remaining[block] || 0;
  }
  if (count >= maxPolyphony && oldest) fadeKey(oldest, now, 0.04);

  const target = manualKeyboardGain(bound);
  const level = now >= bus.t1
    ? bus.to
    : bus.from + (bus.to - bus.from) * ((now - bus.t0) / Math.max(1e-6, bus.t1 - bus.t0));
  const gain = bus.output.gain;
  gain.cancelScheduledValues(now);
  gain.setValueAtTime(level, now);
  const end = target > level ? now + 0.045 : start;
  gain.linearRampToValueAtTime(target, end);
  Object.assign(bus, { from: level, to: target, t0: now, t1: end });

  const voice = { source, gate, midi, start, remaining, sustained: Boolean(sustain), releasing: false };
  bus.voices.add(voice);
  source.onended = () => {
    bus.voices.delete(voice);
    try { source.disconnect(); gate.disconnect(); } catch {}
  };
  source.start(start);
  return voice;
}

// 【练声曲】双时钟硬件前瞻排程同步接入所选真钢琴/电钢音色（零抖动、零削波、暂停 25ms 丝滑静音）
function scheduleScaleVoice(ctx, stdMidi, startAt, holdSec = 1.1, chord = false, activeVoices = null, sustain = true) {
  const safeTone = playbackTone(activePianoTone);
  const canUseRichEngine = !SAMPLE_TONES.has(safeTone) || (grandBank && stdMidi >= 36 && stdMidi <= 96);
  if (!canUseRichEngine) {
    scheduleFallbackVoice(ctx, stdMidi, startAt, holdSec, chord, activeVoices, safeTone);
    return;
  }

  const bus = keyboardBus(ctx);
  const start = Math.max(ctx.currentTime, startAt);
  const releaseFade = sustain ? 0.34 : 0.095;
  const targetDur = Math.min(2.65, Math.max(0.55, holdSec + releaseFade + 0.08));
  const { buffer } = keySample(ctx, bus, stdMidi, targetDur, safeTone);

  const source = ctx.createBufferSource();
  const gate = ctx.createGain();
  source.buffer = buffer;

  const boosted = safeTone === 'stage' || safeTone === 'grand';
  const baseLevel = boosted ? (chord ? (mobilePlayback ? 0.72 : 0.66) : (mobilePlayback ? 1.32 : 1.18))
    : (chord ? (mobilePlayback ? 0.62 : 0.56) : (mobilePlayback ? 0.96 : 0.88));
  const releaseAt = start + Math.max(0.16, holdSec);
  gate.gain.setValueAtTime(baseLevel, start);
  gate.gain.setValueAtTime(baseLevel, releaseAt);
  gate.gain.linearRampToValueAtTime(0.0001, releaseAt + releaseFade);

  source.connect(gate).connect(instrumentOutput(ctx));

  const handle = {
    stopSmooth(now) {
      try {
        gate.gain.cancelScheduledValues(now);
        gate.gain.setValueAtTime(Math.max(0.0001, gate.gain.value || baseLevel * 0.5), now);
        gate.gain.linearRampToValueAtTime(0.0001, now + 0.025);
        source.stop(now + 0.032);
      } catch {}
    },
  };
  if (activeVoices) activeVoices.add(handle);
  source.onended = () => {
    if (activeVoices) activeVoices.delete(handle);
    try { source.disconnect(); gate.disconnect(); } catch {}
  };
  source.start(start);
  source.stop(releaseAt + releaseFade + 0.03);
}

async function synthPianoNote(stdMidi, holdSec = 1.4, sustain = false) {
  const ctx = ensureAudioCtx(), epoch = keyboardEpoch;
  if (getToneMeta(activePianoTone).usesSample && !grandBank && grandLoadState !== 'loading') {
    prepareGrand();
  }
  if(!await resumePlaybackContext(ctx)){
    if(sharedAudioCtx===ctx&&!scaleRecSession){sharedAudioCtx=null;closeAudioContext(ctx)}
    return;
  }
  if (getToneMeta(activePianoTone).usesSample && !grandBank && grandLoad) {
    await Promise.race([grandLoad, new Promise((r) => setTimeout(r, 220))]);
  }
  if (epoch === keyboardEpoch && ctx.state === 'running') {
    playManualKey(ctx, stdMidi, holdSec, sustain, activePianoTone);
  }
}

// 判断当前调是否为单轮练声终点（往返模式回到低调才结束）。
const isLastScaleRoot = (root, dir, startMidi, endMidi, direction) => {
  const lo = Math.min(startMidi, endMidi);
  const hi = Math.max(startMidi, endMidi);
  if (lo === hi) return true;
  if (direction === 'down') return root <= lo;
  if (direction === 'updown') return dir === -1 && root <= lo;
  return root >= hi;
};

// 练声曲设置记忆：读取并校验本机保存的速度、起调、终调、曲型与延音（越界或损坏的值一律忽略）
export const SCALE_PREFS_KEY = 'vc_scale_prefs';
export const SCALE_BPM_MIN = 60;
export const SCALE_BPM_MAX = 360;
export function readScalePrefs(storage, exerciseCount = 4) {
  const out = { bpm: null, start: null, end: null, exIdx: null, sustain: null };
  let raw = null;
  try { raw = JSON.parse(storage?.getItem(SCALE_PREFS_KEY) || 'null'); } catch { raw = null; }
  if (!raw || typeof raw !== 'object') return out;
  const bpm = Math.round(Number(raw.bpm) / 5) * 5;
  if (Number.isFinite(bpm) && bpm >= SCALE_BPM_MIN && bpm <= SCALE_BPM_MAX) out.bpm = bpm;
  const key = (v) => (Number.isInteger(v) && v >= 48 && v <= 84 ? v : null);
  out.start = key(raw.start);
  out.end = key(raw.end);
  if (Number.isInteger(raw.exIdx) && raw.exIdx >= 0 && raw.exIdx < exerciseCount) out.exIdx = raw.exIdx;
  if (typeof raw.sustain === 'boolean') out.sustain = raw.sustain;
  return out;
}

// 跟琴录音默认把人声提前 205 毫秒（实测值）；各手机延迟不同，回听时可用「人声对齐」微调，并记住本机设置。
export const SCALE_VOCAL_ADVANCE_SEC = 0.205;
export const TAKE_ALIGN_KEY = 'vc_scale_take_align_ms';
export function normalizeTakeAlignMs(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return Math.round(SCALE_VOCAL_ADVANCE_SEC * 1000);
  return Math.max(-300, Math.min(800, Math.round(n / 5) * 5));
}
// 正值提前人声，负值延后；只创建新数组，保留原始双轨与固定回听长度。
export function alignVocal(vocal, sampleRate, latencySec = 0) {
  const amount = Number(latencySec);
  const shift = Number.isFinite(amount) ? Math.round(amount * sampleRate) : 0;
  const out = new Float32Array(vocal.length);
  if (shift >= 0) out.set(vocal.subarray(Math.min(shift, vocal.length)));
  else {
    const delay = Math.min(-shift, vocal.length);
    out.set(vocal.subarray(0, vocal.length - delay), delay);
  }
  return out;
}
export function mixScaleTake({ vocal, pianoL, pianoR, sampleRate, latencySec = 0, vocalGain = 1, pianoGain = 0.8 }) {
  const aligned = alignVocal(vocal, sampleRate, latencySec);
  const len = Math.min(aligned.length, pianoL.length, pianoR.length);
  const left = new Float32Array(len);
  const right = new Float32Array(len);
  let peak = 0;
  for (let i = 0; i < len; i++) {
    const v = aligned[i] * vocalGain;
    left[i] = pianoL[i] * pianoGain + v;
    right[i] = pianoR[i] * pianoGain + v;
    const a = Math.max(Math.abs(left[i]), Math.abs(right[i]));
    if (a > peak) peak = a;
  }
  if (peak > 0.98) {
    const k = 0.98 / peak;
    for (let i = 0; i < len; i++) { left[i] *= k; right[i] *= k; }
    peak = 0.98;
  }
  return { left, right, peak, shiftSamples: Math.round((Number(latencySec) || 0) * sampleRate) };
}

// 计算 25 键练声键盘最佳起始 MIDI，确保起调到曲型最高音（含十二度 +19 半音）均落在可亮灯范围内
export function computeDrillKeyboardBase(rootMidi, maxOffset = 12) {
  const highMidi = rootMidi + Math.max(0, Number(maxOffset) || 0);
  const preferred = rootMidi < 60 ? 48 : rootMidi >= 72 ? 72 : 60;
  if (rootMidi >= preferred && highMidi <= preferred + 24) return preferred;
  for (const base of [60, 72, 48]) {
    if (rootMidi >= base && highMidi <= base + 24) return base;
  }
  const minNeeded = Math.max(36, highMidi - 24);
  let base = Math.min(rootMidi, minNeeded);
  // 若起调落在黑键且不挤出高音，微调回最近白键起点更美观
  if (IS_BLACK[((base % 12) + 12) % 12] && highMidi <= base - 1 + 24 && base - 1 >= 36) {
    base -= 1;
  }
  return Math.max(36, Math.min(72, base));
}

// 供媒体控制上一曲/下一曲共用的确定性移调步进（往返模式下可丝滑跨过顶点折返，绝不卡死）
export function shiftScalePosition(rootMidi, curDir, delta, startMidi, endMidi, scaleDir = 'updown') {
  const lo = Math.min(startMidi, endMidi);
  const hi = Math.max(startMidi, endMidi);
  if (lo === hi) return { rootMidi: lo, dir: scaleDir === 'down' ? -1 : 1 };

  const seq = [];
  if (scaleDir === 'down') {
    for (let m = hi; m >= lo; m--) seq.push({ rootMidi: m, dir: -1 });
  } else if (scaleDir === 'up') {
    for (let m = lo; m <= hi; m++) seq.push({ rootMidi: m, dir: 1 });
  } else {
    for (let m = lo; m <= hi; m++) seq.push({ rootMidi: m, dir: 1 });
    for (let m = hi - 1; m >= lo; m--) seq.push({ rootMidi: m, dir: -1 });
  }

  let idx = seq.findIndex((item) => item.rootMidi === rootMidi && item.dir === curDir);
  if (idx < 0) idx = seq.findIndex((item) => item.rootMidi === rootMidi);
  if (idx < 0) idx = 0;
  const nextIdx = Math.max(0, Math.min(seq.length - 1, idx + (delta >= 0 ? 1 : -1)));
  return seq[nextIdx];
}

// 供自动化测试与双时钟调度器共用的纯确定性步进状态机：升调、降调或单次往返，结束不循环。
// 练声曲：保留按拍计算的组间休止与和弦时值，每次和弦后额外留 0.5 秒吸气。
export function stepScaleCursor(cursor, pattern, startMidi, endMidi, bpm, sustainOn = true, inhaleBeats = 1, direction = 'up') {
  const stepSec = 60 / Math.max(SCALE_BPM_MIN, Math.min(SCALE_BPM_MAX, Number(bpm) || 95));
  const at = cursor.nextTime;
  if (cursor.phase === 'done') return { kind: 'finish', time: at, rootMidi: cursor.rootMidi };
  if (cursor.phase === 'chord') {
    const hold = Math.max(0.2, stepSec * 1.15);
    cursor.phase = 'inhale';
    cursor.stepIdx = 0;
    cursor.nextTime = at + stepSec;
    return { kind: 'chord', time: at, rootMidi: cursor.rootMidi, notes: [0, 4, 7].map((iv) => cursor.rootMidi + iv), hold };
  }
  if (cursor.phase === 'inhale') {
    const inhaleSec = stepSec * Math.max(0.5, Math.min(2, Number(inhaleBeats) || 1)) + 0.5;
    cursor.phase = 'notes';
    cursor.stepIdx = 0;
    cursor.nextTime = at + inhaleSec;
    return { kind: 'inhale', time: at, rootMidi: cursor.rootMidi, duration: inhaleSec };
  }
  if (cursor.stepIdx < pattern.length) {
    const idx = cursor.stepIdx;
    const noteMidi = cursor.rootMidi + pattern[idx];
    // 快速度时把音符时值收紧，避免 300+ BPM 前后音糊成一片；常规速度时值不变
    const hold = sustainOn
      ? Math.max(Math.min(0.36, stepSec * 1.6), stepSec * 1.18)
      : Math.max(Math.min(0.24, stepSec), stepSec * 0.72);
    cursor.stepIdx++;
    // 最后一组的末音保留完整时值，不追加换调休止。
    const terminal = cursor.stepIdx === pattern.length && isLastScaleRoot(cursor.rootMidi, cursor.dir, startMidi, endMidi, direction);
    cursor.nextTime = at + (terminal ? hold : stepSec);
    return { kind: 'note', time: at, rootMidi: cursor.rootMidi, stepIdx: idx, noteMidi, hold, stepSec };
  }
  const prevRoot = cursor.rootMidi;
  const lo = Math.min(startMidi, endMidi);
  const hi = Math.max(startMidi, endMidi);
  let nextDir = cursor.dir === -1 ? -1 : 1;
  if (isLastScaleRoot(prevRoot, nextDir, startMidi, endMidi, direction)) {
    cursor.phase = 'done';
    cursor.nextTime = Infinity;
    return { kind: 'finish', time: at, rootMidi: prevRoot };
  }
  if (direction === 'down') nextDir = -1;
  else if (direction === 'updown' && prevRoot >= hi) nextDir = -1;
  else if (direction === 'up') nextDir = 1;
  const nextRoot = Math.max(lo, Math.min(hi, prevRoot + nextDir));
  cursor.rootMidi = nextRoot;
  cursor.dir = nextDir;
  cursor.phase = 'chord';
  cursor.stepIdx = 0;
  cursor.nextTime = at + stepSec;
  return { kind: 'rest', time: at, rootMidi: nextRoot, dir: nextDir };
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

export function initPianoKeyboard({ onMatchPitch, onRecordCheckStart, encodeWav, onSaveScaleTake } = {}) {
  // ======================== 1. 独立「键盘」（4 款钢琴音色切换 + 真钢琴延音踏板 + 4 档音域 + 25 键 + 跟唱测音准） ========================
  const freeContainer = document.getElementById('freePianoKeysContainer');
  const keyboardPanel = document.getElementById('keyboardPanel');
  const grandStatusBtn = document.getElementById('grandStatus');
  const grandSampleHint = document.getElementById('grandSampleHint');
  const grandStatusText = document.getElementById('grandStatusText');
  const grandRetrySample = document.getElementById('grandRetrySample');
  const freeSustainBtn = document.getElementById('freePianoSustainBtn');
  const freeSustainText = document.getElementById('freePianoSustainText');
  const drillToneBadge = document.getElementById('drillToneBadge');
  const drillToneBadgeText = document.getElementById('drillToneBadgeText');
  const freePlayedEl = document.getElementById('freePianoActiveNote');
  const matchKeyBtn = document.getElementById('matchKeyPitchBtn');
  const freeRangeBtns = Array.from(document.querySelectorAll('.free-piano-range-btn'));

  let freeStartMidi = 48; // 默认 C2–C4（MIDI 48..72）
  let lastFreeMidi = null;
  let freeKeyMap = new Map();
  let freeSustainOn = loadSavedSustain();
  let spacePedalHeld = false;

  const isFreeSustainActive = () => freeSustainOn || spacePedalHeld;

  const syncToneUI = () => {
    const zh = isZh();
    const meta = getToneMeta(activePianoTone);
    if (grandStatusText) grandStatusText.textContent=zh?'切换乐器':'Instrument';
    if (grandStatusBtn) {
      grandStatusBtn.title=zh?'切换乐器':'Switch instrument';
      grandStatusBtn.setAttribute('aria-label',zh?'当前音色：'+meta.nameZh+'，点击切换':'Current tone: '+meta.nameEn+', tap to switch');
    }
    if (grandSampleHint) {
      const failed=meta.usesSample && grandLoadState==='failed';
      const loading=meta.usesSample && grandLoadState==='loading';
      grandSampleHint.textContent=zh?(failed?'合成兜底':loading?'正在加载采样':meta.tagZh):(failed?'Synth fallback':loading?'Loading samples':meta.tagEn);
      if(grandRetrySample)grandRetrySample.hidden=!failed;
    }
    if (drillToneBadgeText) {
      drillToneBadgeText.textContent = zh ? '切换乐器' : 'Instrument';
    }
    if (drillToneBadge) {
      drillToneBadge.title = zh ? '切换乐器' : 'Switch instrument';
      drillToneBadge.setAttribute('aria-label',zh?'切换乐器 · '+meta.nameZh:'Instrument · '+meta.nameEn);
    }
    document.querySelectorAll('[data-instrument-current]').forEach(el=>{el.dataset.instrumentIcon=activePianoTone});
    document.querySelectorAll('#instrumentPicker [data-instrument]').forEach(btn=>{
      const t=getToneMeta(btn.dataset.instrument);
      btn.setAttribute('aria-label',zh?t.nameZh:t.nameEn);
      btn.title=zh?t.nameZh:t.nameEn;
      btn.setAttribute('aria-pressed',String(btn.dataset.instrument===activePianoTone));
      btn.querySelector('.instrument-art').dataset.instrumentIcon=btn.dataset.instrument;
    });
  };

  const syncFreeSustainUI = () => {
    const zh = isZh();
    const on = isFreeSustainActive();
    if (freeSustainBtn) {
      freeSustainBtn.classList.toggle('is-on', on);
      freeSustainBtn.setAttribute('aria-checked', String(on));
      freeSustainBtn.title = zh
        ? '踩下/松开延音踏板（电脑端可按住空格键）'
        : 'Toggle sustain pedal (hold Space on desktop)';
    }
    if (freeSustainText) {
      freeSustainText.textContent = zh ? (on ? '延音 开' : '延音 关') : (on ? 'Sustain On' : 'Sustain Off');
    }
  };

  const setActiveTone = (nextToneId, audition = false) => {
    if (!VALID_TONE_IDS.has(nextToneId)) return;
    const changed = nextToneId !== activePianoTone;
    activePianoTone = nextToneId;
    try { localStorage.setItem('vc_piano_tone', activePianoTone); } catch {}
    if (changed) stopManualKeys();
    if (getToneMeta(activePianoTone).usesSample && !grandBank) prepareGrand();
    syncToneUI();
    if (audition && keyboardPanel && !keyboardPanel.classList.contains('hidden')) {
      const previewMidi = lastFreeMidi ?? (freeStartMidi + 12);
      synthPianoNote(previewMidi, isFreeSustainActive() ? 2.2 : 1.05, isFreeSustainActive());
      flashKey(freeKeyMap, previewMidi, 240);
    }
  };

  const instrumentPicker=document.getElementById('instrumentPicker');
  function openInstrumentPicker(){
    if(isPlaying||scaleRecSession||scaleRec||scaleRecStarting)return;
    syncToneUI();
    if(!instrumentPicker.open){
      instrumentPicker.showModal();
      // 避免 showModal() 默认自动聚焦第 1 个三角钢琴按钮，导致切换其他乐器后三角钢琴仍亮焦点框
      instrumentPicker.focus({ preventScroll: true });
    }
  }
  onGrandStateChange = syncToneUI;
  grandStatusBtn?.addEventListener('click',openInstrumentPicker);
  grandRetrySample?.addEventListener('click', () => prepareGrand());
  drillToneBadge?.addEventListener('click',openInstrumentPicker);
  instrumentPicker?.querySelectorAll('[data-instrument]').forEach(btn=>btn.addEventListener('click',()=>{
    setActiveTone(btn.dataset.instrument,false);instrumentPicker.close();
  }));
  instrumentPicker?.addEventListener('click',e=>{if(e.target===instrumentPicker)instrumentPicker.close()});

  freeSustainBtn?.addEventListener('click', () => {
    freeSustainOn = !freeSustainOn;
    try { localStorage.setItem('vc_piano_sustain', freeSustainOn ? '1' : '0'); } catch {}
    if (!isFreeSustainActive()) releaseSustainedKeys();
    syncFreeSustainUI();
  });

  // 电脑端物理延音踏板快捷键：在键盘页按住空格键踩下延音，松开即 110ms 制音收静
  const isKeyboardPanelActive = () => {
    const toolsPanel = document.getElementById('toolsPanel');
    return Boolean(
      keyboardPanel &&
      !keyboardPanel.classList.contains('hidden') &&
      toolsPanel &&
      !toolsPanel.classList.contains('hidden')
    );
  };
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Space' || e.repeat || !isKeyboardPanelActive()) return;
    const tag = (e.target?.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return;
    e.preventDefault();
    spacePedalHeld = true;
    syncFreeSustainUI();
  });
  window.addEventListener('keyup', (e) => {
    if (e.code !== 'Space' || !spacePedalHeld) return;
    spacePedalHeld = false;
    if (!isFreeSustainActive()) releaseSustainedKeys();
    syncFreeSustainUI();
  });
  window.addEventListener('blur', () => {
    if (spacePedalHeld) {
      spacePedalHeld = false;
      if (!isFreeSustainActive()) releaseSustainedKeys();
      syncFreeSustainUI();
    }
  });

  window.addEventListener('online', () => { if (getToneMeta(activePianoTone).usesSample&&!grandBank) prepareGrand(); });
  // 钢琴采样延后到首屏画好、手机空闲时再解码；用户提前点击任何地方则立即开始
  const kickGrand = () => { if (getToneMeta(activePianoTone).usesSample&&!grandBank && grandLoadState !== 'loading') prepareGrand(); };
  document.addEventListener('pointerdown', kickGrand, { once: true, capture: true });
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(kickGrand, { timeout: 1500 });
  else setTimeout(kickGrand, 1200);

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
    const sustain = isFreeSustainActive();
    synthPianoNote(midi, sustain ? 2.6 : 1.25, sustain);
    flashKey(freeKeyMap, midi, sustain ? 340 : 240);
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
  syncFreeSustainUI();
  syncToneUI();

  // ======================== 2. 「钢琴练声曲」（同步所选真实大钢琴/电钢音色 + 硬件双时钟零漂移排程） ========================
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
  // 固定往返：忽略旧版曾保存的单向偏好，不改动练声谱型和时钟。
  const scaleDir = 'updown';
  let selectedExIdx = 0;
  let drillStartMidi = 60;  // C3 (261.63 Hz)
  let drillKeyMap = new Map();
  let customStartMidi = 60; // C3
  let customEndMidi = 67;   // G3
  let currentBpm = Number(bpmInput?.value || 95);
  let sustainOn = sustainCheckbox ? sustainCheckbox.checked : true;

  // 恢复上次的练声曲设置（速度、起调、终调、曲型、延音）
  {
    const saved = readScalePrefs(globalThis.localStorage, VOCAL_EXERCISES.length);
    if (saved.bpm !== null) currentBpm = saved.bpm;
    if (saved.start !== null) customStartMidi = saved.start;
    if (saved.end !== null) customEndMidi = saved.end;
    if (saved.exIdx !== null) selectedExIdx = saved.exIdx;
    if (saved.sustain !== null) sustainOn = saved.sustain;
    if (bpmInput) bpmInput.value = String(currentBpm);
    if (bpmValEl) bpmValEl.textContent = `${currentBpm} BPM`;
    if (sustainCheckbox) sustainCheckbox.checked = sustainOn;
  }
  const saveScalePrefs = () => {
    try {
      globalThis.localStorage?.setItem(SCALE_PREFS_KEY, JSON.stringify({
        bpm: currentBpm, start: customStartMidi, end: customEndMidi, exIdx: selectedExIdx, sustain: sustainOn,
      }));
    } catch {}
  };

  const getFirstRoot = () => {
    const lo = Math.min(customStartMidi, customEndMidi);
    const hi = Math.max(customStartMidi, customEndMidi);
    if (scaleDir === 'down') return hi;
    return lo;
  };
  const getInitialDir = () => {
    if (scaleDir === 'down') return -1;
    return 1;
  };

  let isPlaying = false;
  let isPaused = false;
  let isCompleted = false;
  let timerId = null;
  let playSession = 0;
  const inhaleBeats = 1;
  let curRootMidi = getFirstRoot();
  let curDir = getInitialDir();
  let curPhase = 'chord';
  let curStepIdx = 0;
  let activeScoreStep = -1;

  const getEx = () => VOCAL_EXERCISES[selectedExIdx] || VOCAL_EXERCISES[0];
  const getGroupTotal = () => {
    const span = Math.abs(customEndMidi - customStartMidi);
    if (scaleDir === 'updown') return span * 2 + 1;
    return span + 1;
  };
  const getGroupIndex = (root) => {
    const lo = Math.min(customStartMidi, customEndMidi);
    const hi = Math.max(customStartMidi, customEndMidi);
    const span = hi - lo;
    if (span === 0) return 1;
    if (scaleDir === 'down') return Math.min(span + 1, Math.max(1, hi - root + 1));
    if (scaleDir === 'updown') {
      if (curDir === -1) return Math.min(span * 2 + 1, span + (hi - root) + 1);
      return Math.min(span + 1, Math.max(1, root - lo + 1));
    }
    return Math.min(span + 1, Math.max(1, root - lo + 1));
  };
  const getStepMs = () => Math.round(60000 / Math.max(SCALE_BPM_MIN, Math.min(SCALE_BPM_MAX, currentBpm)));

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

  const renderDrillPiano = () => {
    const ex = getEx();
    const maxOffset = Math.max(...ex.pattern);
    drillStartMidi = computeDrillKeyboardBase(curRootMidi, maxOffset);
    drillKeyMap = build25KeyPiano(drillPianoContainer, drillStartMidi, (midi) => {
      isCompleted = false;
      synthPianoNote(midi, sustainOn ? 2.4 : 0.85, sustainOn);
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
        saveScalePrefs();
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
    const dirArrow = curDir === -1 ? '↓ ' : '↑ ';
    const total = getGroupTotal();
    if (drillStatusLeft) {
      if (isCompleted) {
        drillStatusLeft.textContent = zh ? '练声结束' : 'Practice complete';
      } else if (noteMidi !== null) {
        drillStatusLeft.textContent = zh
          ? `${dirArrow}当前调 ${stdMidiToVocalLabel(curRootMidi)} · ${stdMidiToVocalLabel(noteMidi)} · ${stdMidiToFreq(noteMidi).toFixed(1)} Hz`
          : `${dirArrow}Key ${stdMidiToVocalLabel(curRootMidi)} · ${stdMidiToVocalLabel(noteMidi)} · ${stdMidiToFreq(noteMidi).toFixed(1)} Hz`;
      } else if (isPaused) {
        drillStatusLeft.textContent = zh
          ? `已暂停于 ${dirArrow}${stdMidiToVocalLabel(curRootMidi)}（点击继续）`
          : `Paused at ${dirArrow}${stdMidiToVocalLabel(curRootMidi)} (tap Resume)`;
      } else {
        drillStatusLeft.textContent = zh
          ? `${dirArrow}当前调 ${stdMidiToVocalLabel(curRootMidi)} · 最高音 ${highestNote}`
          : `${dirArrow}Key ${stdMidiToVocalLabel(curRootMidi)} · Peak ${highestNote}`;
      }
    }
    if (drillStatusRight) {
      const idxShow = isCompleted ? total : getGroupIndex(curRootMidi);
      drillStatusRight.textContent = zh
        ? `${idxShow} / ${total} 组`
        : `Set ${idxShow} / ${total}`;
    }
    if(drillToneBadge)drillToneBadge.disabled=isPlaying;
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
      // 播放中显示「停止」（停在当前位置）；已停住时变成「从头」，再点才回到开头
      stopResetBtn.textContent = isPaused ? (zh ? '↺ 从头' : '↺ Restart') : (zh ? '■ 停止' : '■ Stop');
      stopResetBtn.title = isPaused ? (zh ? '回到第 1 组' : 'Back to set 1') : (zh ? '停在当前位置，再点播放从这里继续' : 'Stop here; Play resumes from this point');
    }
  };

  const activeScaleVoices = new Set();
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

  const shiftActiveRoot = (delta) => {
    const nextPos = shiftScalePosition(curRootMidi, curDir, delta, customStartMidi, customEndMidi, scaleDir);
    curRootMidi = nextPos.rootMidi;
    curDir = nextPos.dir;
    curPhase = 'chord';
    curStepIdx = 0;
    isCompleted = false;
    if (isPlaying) {
      stopDrill(false);
      startOrPauseDrill();
    } else {
      renderDrillPiano();
      syncStatusAndButtons();
    }
  };

  // 自然播完收尾：保留最后一个音已在音频时间轴排好的 releaseFade 自然余音不硬掐断，同步满组进度并自动待机
  const finishDrill = () => {
    if (scaleRec) finalizeScaleRecording(450);
    playSession++;
    clearInterval(timerId);
    timerId = null;
    uiQueue.length = 0;
    if (drillWakeHeld) {
      drillWakeHeld = false;
      releaseWakeLock();
    }
    isPlaying = false;
    isPaused = false;
    isCompleted = true;
    curRootMidi = getFirstRoot();
    curDir = getInitialDir();
    curPhase = 'chord';
    curStepIdx = 0;
    activeScoreStep = -1;
    updateScaleMediaSession('none');
    renderDrillPiano();
    renderScoreBar();
    syncStatusAndButtons();
  };

  const stopDrill = (resetToStart = true) => {
    if (scaleRec) finalizeScaleRecording(0);
    const wasPlaying = isPlaying;
    playSession++;
    clearInterval(timerId);
    timerId = null;
    uiQueue.length = 0;
    const now = sharedAudioCtx?.currentTime || 0;
    for (const v of activeScaleVoices) {
      try { v.stopSmooth ? v.stopSmooth(now) : v.stop?.(); } catch {}
    }
    activeScaleVoices.clear();
    if (drillWakeHeld) {
      drillWakeHeld = false;
      releaseWakeLock();
    }
    isPlaying = false;
    if (resetToStart) {
      isPaused = false;
      isCompleted = false;
      curRootMidi = getFirstRoot();
      curDir = getInitialDir();
      curPhase = 'chord';
      curStepIdx = 0;
      activeScoreStep = -1;
      updateScaleMediaSession('none');
    } else if (wasPlaying) {
      // 仅当原本真在播放时才进入暂停态，防止切 Tab 或首次加载把待机状态误置为“已暂停”
      isPaused = true;
      isCompleted = false;
      updateScaleMediaSession('paused');
    } else {
      return;
    }
    renderScoreBar();
    syncStatusAndButtons();
  };

  const startOrPauseDrill = async () => {
    if (isPlaying) {
      stopDrill(false);
      return;
    }

    isCompleted = false;
    if (!isPaused) {
      curRootMidi = getFirstRoot();
      curDir = getInitialDir();
      curPhase = 'chord';
      curStepIdx = 0;
    }
    isPlaying = true;
    isPaused = false;
    const session = ++playSession;
    renderDrillPiano();
    syncStatusAndButtons();

    const ctx = ensureAudioCtx();
    if(!await resumePlaybackContext(ctx)){
      if(session===playSession&&isPlaying)stopDrill(false);
      if(sharedAudioCtx===ctx&&!scaleRecSession){sharedAudioCtx=null;closeAudioContext(ctx)}
      return;
    }
    if (!isPlaying || session !== playSession || ctx!==sharedAudioCtx) return;

    if (getToneMeta(activePianoTone).usesSample && !grandBank) {
      await Promise.race([prepareGrand(), new Promise((r) => setTimeout(r, 450))]);
      if (!isPlaying || session !== playSession || ctx !== sharedAudioCtx) return;
    }

    drillWakeHeld = true;
    holdWakeLock();
    updateScaleMediaSession('playing');

    const cursor = {
      rootMidi: curRootMidi,
      dir: curDir,
      phase: curPhase,
      stepIdx: curStepIdx,
      nextTime: ctx.currentTime + 0.02,
    };

    const flushVisualQueue = () => {
      const now = ctx.currentTime;
      while (uiQueue.length && uiQueue[0].time <= now + (uiQueue[0].finish ? 0 : 0.012)) {
        const evt = uiQueue.shift();
        curRootMidi = evt.nextRootState.rootMidi;
        if (evt.nextRootState.dir === 1 || evt.nextRootState.dir === -1) curDir = evt.nextRootState.dir;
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
          inhaleBeats,
          scaleDir
        );
        const snapshot = { rootMidi: cursor.rootMidi, dir: cursor.dir, phase: cursor.phase, stepIdx: cursor.stepIdx };
        if (evt.kind === 'finish') {
          uiQueue.push({
            time: evt.time,
            finish: true,
            nextRootState: snapshot,
            apply: () => {
              finishDrill();
            },
          });
          break;
        } else if (evt.kind === 'chord') {
          evt.notes.forEach((m) => scheduleScaleVoice(ctx, m, evt.time, evt.hold, true, activeScaleVoices, sustainOn));
          uiQueue.push({
            time: evt.time,
            nextRootState: { rootMidi: evt.rootMidi, dir: cursor.dir, phase: 'inhale', stepIdx: 0 },
            apply: () => {
              const maxOffset = Math.max(...getEx().pattern);
              const desiredBase = computeDrillKeyboardBase(evt.rootMidi, maxOffset);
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
            nextRootState: { rootMidi: evt.rootMidi, dir: cursor.dir, phase: 'notes', stepIdx: 0 },
            apply: () => {
              if (drillStatusLeft) drillStatusLeft.textContent = isZh() ? `吸气 · ${evt.duration.toFixed(1)} 秒` : `Inhale · ${evt.duration.toFixed(1)} s`;
            },
          });
        } else if (evt.kind === 'note') {
          scheduleScaleVoice(ctx, evt.noteMidi, evt.time, evt.hold, false, activeScaleVoices, sustainOn);
          uiQueue.push({
            time: evt.time,
            nextRootState: snapshot,
            apply: () => {
              const maxOffset = Math.max(...getEx().pattern);
              const desiredBase = computeDrillKeyboardBase(evt.rootMidi, maxOffset);
              if (desiredBase !== drillStartMidi) renderDrillPiano();
              activeScoreStep = evt.stepIdx;
              renderScoreBar();
              flashKey(drillKeyMap, evt.noteMidi, Math.max(110, Math.round(evt.stepSec * 1000) - 40));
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
    if (isPlaying && session === playSession) timerId = setInterval(pumpScaleClock, 25);
  };

  startKeySelect?.addEventListener('change', () => {
    customStartMidi = Number(startKeySelect.value) || 60;
    saveScalePrefs();
    stopDrill(true);
    renderDrillPiano();
    syncPresetHighlights();
    syncStatusAndButtons();
  });

  endKeySelect?.addEventListener('change', () => {
    customEndMidi = Number(endKeySelect.value) || 67;
    saveScalePrefs();
    stopDrill(true);
    renderDrillPiano();
    syncPresetHighlights();
    syncStatusAndButtons();
  });

  presetBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      customStartMidi = Number(btn.getAttribute('data-start')) || 60;
      customEndMidi = Number(btn.getAttribute('data-end')) || 67;
      if (startKeySelect) startKeySelect.value = String(customStartMidi);
      if (endKeySelect) endKeySelect.value = String(customEndMidi);
      saveScalePrefs();
      stopDrill(true);
      renderDrillPiano();
      syncPresetHighlights();
      syncStatusAndButtons();
    });
  });

  bpmInput?.addEventListener('input', () => {
    currentBpm = Number(bpmInput.value) || 95;
    if (bpmValEl) bpmValEl.textContent = `${currentBpm} BPM`;
    saveScalePrefs();
  });
  bpmInput?.addEventListener('change', saveScalePrefs);

  sustainCheckbox?.addEventListener('change', () => {
    sustainOn = Boolean(sustainCheckbox.checked);
    saveScalePrefs();
    if (!sustainOn) releaseSustainedKeys();
  });

  playToggleBtn?.addEventListener('click', startOrPauseDrill);
  stopResetBtn?.addEventListener('click', () => {
    // 第一下：停在当前位置（再点播放接着唱）；已停住时再点：回到开头
    if (isPlaying) stopDrill(false);
    else stopDrill(true);
  });
  recordCheckBtn?.addEventListener('click', () => {
    stopDrill(false);
    if (typeof onRecordCheckStart === 'function') {
      onRecordCheckStart(curRootMidi);
    }
  });

  // ======================== 3. 跟琴录音：人声（麦克风）+ 琴声（内部数字信号）同一时钟双轨录制 ========================
  const recTakeBtn = document.getElementById('drillRecTakeBtn');
  const recTakeText = document.getElementById('drillRecTakeText');
  const takePanel = document.getElementById('scaleTakePanel');
  const takeMeta = document.getElementById('scaleTakeMeta');
  const takeStatus = document.getElementById('scaleTakeStatus');
  const takePlayBtn = document.getElementById('scaleTakePlayBtn');
  const takeSeek = document.getElementById('scaleTakeSeek');
  const takeTime = document.getElementById('scaleTakeTime');
  const voiceVol = document.getElementById('scaleTakeVoiceVol');
  const pianoVol = document.getElementById('scaleTakePianoVol');
  const voiceVal = document.getElementById('scaleTakeVoiceVal');
  const pianoVal = document.getElementById('scaleTakePianoVal');
  const takeExportBtn = document.getElementById('scaleTakeExportBtn');
  const takeSaveBtn = document.getElementById('scaleTakeSaveBtn');
  let scaleRec = null;
  let scaleRecStarting = false;
  let lastTake = null;
  let lastMixBlob = null;
  let takeStatusKey = '';
  // ---- 人声对齐：人声听起来比琴慢就点「人声提前」，比琴快就点「人声推后」；数值记在本机，下次录音直接用 ----
  const alignRange = document.getElementById('scaleTakeAlign');
  const alignVal = document.getElementById('scaleTakeAlignVal');
  const alignEarlier = document.getElementById('scaleTakeAlignEarlier');
  const alignLater = document.getElementById('scaleTakeAlignLater');
  const alignReset = document.getElementById('scaleTakeAlignReset');
  const defaultAlignMs = Math.round(SCALE_VOCAL_ADVANCE_SEC * 1000);
  let takeAlignMs = defaultAlignMs;
  try {
    const saved = globalThis.localStorage?.getItem(TAKE_ALIGN_KEY);
    if (saved !== null && saved !== undefined) takeAlignMs = normalizeTakeAlignMs(saved);
  } catch {}
  const syncAlignUI = () => {
    if (alignRange) alignRange.value = String(takeAlignMs);
    if (alignVal) {
      const zh = isZh();
      alignVal.textContent = takeAlignMs >= 0
        ? (zh ? `人声提前 ${takeAlignMs} ms` : `Voice ${takeAlignMs} ms earlier`)
        : (zh ? `人声推后 ${-takeAlignMs} ms` : `Voice ${-takeAlignMs} ms later`);
    }
    if (alignReset) alignReset.disabled = takeAlignMs === defaultAlignMs;
  };
  const setTakeAlign = (value) => {
    const ms = normalizeTakeAlignMs(value);
    if (ms === takeAlignMs) { syncAlignUI(); return; }
    takeAlignMs = ms;
    try { globalThis.localStorage?.setItem(TAKE_ALIGN_KEY, String(ms)); } catch {}
    syncAlignUI();
    if (lastTake) {
      lastTake.saved = false;
      renderTakeReview(false);
    }
  };
  const TAKE_MSG = {
    mic: ['请允许麦克风权限…', 'Allow microphone access…'],
    rec: ['● 录音中 · 练声曲播完自动停', '● Recording · Stops when the scale ends'],
    short: ['录音太短，请至少唱完一组。', 'Too short. Sing at least one set.'],
    done: ['录好了，点「▶ 回听」听听自己唱得怎么样。', 'Done. Tap ▶ Play to hear your take.'],
    noVoice: ['这次没有录到人声：请检查麦克风权限，或手机是否把麦克风静音。琴声已录好，可以回听。', 'No voice was captured. Check microphone permission or mute. The piano track was recorded.'],
    saving: ['正在存入练习记录…', 'Saving to history…'],
    saved: ['✓ 已存入练习记录', '✓ Saved to history'],
    saveFail: ['保存失败，可先导出 WAV 保留。', 'Could not save. Export the WAV instead.'],
  };
  const setTakeStatus = (key, raw = '') => {
    takeStatusKey = key;
    if (!takeStatus) return;
    takeStatus.textContent = key === 'raw' ? raw : key ? TAKE_MSG[key][isZh() ? 0 : 1] : '';
  };
  const syncRecUI = () => {
    const zh = isZh();
    const on = Boolean(scaleRec);
    recTakeBtn?.classList.toggle('is-recording', on);
    recTakeBtn?.setAttribute('aria-pressed', String(on));
    if (recTakeBtn) recTakeBtn.disabled = scaleRecStarting;
    if (recTakeText) recTakeText.textContent = on ? (zh ? '结束录音' : 'Stop take') : (zh ? '跟琴录音' : 'Record take');
    if (takeStatusKey && takeStatusKey !== 'raw') setTakeStatus(takeStatusKey);
  };

  const takeTitle = () => {
    const zh = isZh();
    const ex = getEx();
    const range = `${stdMidiToVocalLabel(customStartMidi)}–${stdMidiToVocalLabel(customEndMidi)}`;
    return `${zh ? '跟琴录音' : 'Scale take'} · ${zh ? ex.titleZh : ex.titleEn} ${range} · ${currentBpm} BPM`;
  };

  // ---- 回听：直接用 Web Audio 播放（不用 <audio>），避免手机刚录完音把声音切到听筒导致听不见 ----
  let takeBuffer = null;
  let takeSrc = null;
  let takePlayAt = 0;
  let takeOffset = 0;
  let takeRaf = 0;
  const fmtSec = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
  const takeDur = () => (takeBuffer ? takeBuffer.duration : 0);
  const syncTakeTime = (pos) => {
    if (takeTime) takeTime.textContent = `${fmtSec(pos)} / ${fmtSec(takeDur())}`;
    if (takeSeek && takeDur() > 0) takeSeek.value = String(Math.round((pos / takeDur()) * 1000));
  };
  const syncTakePlayBtn = () => {
    if (takePlayBtn) takePlayBtn.textContent = takeSrc ? (isZh() ? '⏸ 暂停' : '⏸ Pause') : (isZh() ? '▶ 回听' : '▶ Play');
  };
  const stopTakePlayback = (keepPos = true) => {
    if (takeSrc) {
      const ctx = sharedAudioCtx;
      if (keepPos && ctx) takeOffset = Math.min(takeDur(), takeOffset + (ctx.currentTime - takePlayAt));
      const src = takeSrc;
      takeSrc = null;
      src.onended = null;
      try { src.stop(); } catch {}
      try { src.disconnect(); } catch {}
    }
    cancelAnimationFrame(takeRaf);
    syncTakePlayBtn();
  };
  const startTakePlayback = async () => {
    if (!takeBuffer) return;
    if (takeOffset >= takeDur() - 0.05) takeOffset = 0;
    if (isPlaying) stopDrill(false);
    const ctx = ensureAudioCtx();
    if(!await resumePlaybackContext(ctx)||ctx!==sharedAudioCtx){
      if(sharedAudioCtx===ctx&&!scaleRecSession){sharedAudioCtx=null;closeAudioContext(ctx)}
      return;
    }
    const src = ctx.createBufferSource();
    src.buffer = takeBuffer;
    src.connect(ctx.destination);
    takePlayAt = ctx.currentTime;
    src.start(0, takeOffset);
    takeSrc = src;
    src.onended = () => {
      if (takeSrc !== src) return;
      takeSrc = null;
      takeOffset = 0;
      cancelAnimationFrame(takeRaf);
      syncTakeTime(0);
      syncTakePlayBtn();
    };
    const tick = () => {
      if (takeSrc !== src) return;
      syncTakeTime(Math.min(takeDur(), takeOffset + ctx.currentTime - takePlayAt));
      takeRaf = requestAnimationFrame(tick);
    };
    tick();
    syncTakePlayBtn();
  };

  const finalizeScaleRecording = (delayMs = 0) => {
    const r = scaleRec;
    if (!r || r.finalizing) return;
    r.finalizing = true;
    setTimeout(() => {
      if (scaleRec !== r) return;
      scaleRec = null;
      try { r.proc.onaudioprocess = null; } catch {}
      try { r.tap.disconnect(r.split); } catch {}
      r.nodes.forEach((n) => { try { n.disconnect(); } catch {} });
      r.stream.getTracks().forEach((t) => t.stop());
      scaleRecSession = false;
      ensureAudioSession('playback');
      // 录完立刻换回“纯播放”音频引擎：边放边录模式下建的引擎在手机上会把声音送到听筒（几乎听不见），
      // 不换的话录完以后键盘、练声曲和回听都会像“没声音”
      if (sharedAudioCtx === r.ctx) {
        sharedAudioCtx = null;
        r.ctx.close().catch(() => {});
      }
      const join = (list) => {
        const out = new Float32Array(r.frames);
        let o = 0;
        for (const a of list) {
          if (o >= r.frames) break;
          const n = Math.min(a.length, r.frames - o);
          out.set(a.subarray(0, n), o);
          o += n;
        }
        return out;
      };
      const sr = r.ctx.sampleRate;
      if (r.frames < sr * 0.8) {
        setTakeStatus('short');
        syncRecUI();
        return;
      }
      lastTake = {
        vocal: join(r.chunks[0]),
        pianoL: join(r.chunks[1]),
        pianoR: join(r.chunks[2]),
        sampleRate: sr,
        title: r.title,
        saved: false,
      };
      renderTakeReview(true);
      setTakeStatus(r.peak < 0.002 ? 'noVoice' : 'done');
      syncRecUI();
      takePanel?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    }, delayMs);
  };

  const renderTakeReview = (fresh = false) => {
    if (!lastTake || typeof encodeWav !== 'function') return;
    const wasPlaying = Boolean(takeSrc);
    stopTakePlayback(true);
    if (fresh) takeOffset = 0;
    const vg = Number(voiceVol?.value ?? 100) / 100;
    const pg = Number(pianoVol?.value ?? 80) / 100;
    const mix = mixScaleTake({ ...lastTake, latencySec: takeAlignMs / 1000, vocalGain: vg, pianoGain: pg });
    lastMixBlob = encodeWav({
      numberOfChannels: 2,
      sampleRate: lastTake.sampleRate,
      length: mix.left.length,
      getChannelData: (c) => (c ? mix.right : mix.left),
    });
    const ctx = ensureAudioCtx();
    takeBuffer = ctx.createBuffer(2, Math.max(1, mix.left.length), lastTake.sampleRate);
    takeBuffer.getChannelData(0).set(mix.left);
    takeBuffer.getChannelData(1).set(mix.right);
    if (takeMeta) takeMeta.textContent = `${lastTake.title} · ${(mix.left.length / lastTake.sampleRate).toFixed(1)}s`;
    if (takePanel) takePanel.hidden = false;
    if (takeSaveBtn) takeSaveBtn.disabled = Boolean(lastTake.saved);
    syncTakeTime(takeOffset);
    syncTakePlayBtn();
    if (wasPlaying) startTakePlayback();
  };

  // 外放时开启系统回声消除：扬声器里的琴声会被去掉、人声保留（琴声另走内部通道录制）；不开降噪和自动增益，保留真实音色
  const openVoiceMic = async () => {
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false },
        video: false,
      });
    } catch (e) {
      if (['NotAllowedError', 'SecurityError', 'NotFoundError', 'NotReadableError'].includes(e?.name)) throw e;
      return getMic(true);
    }
  };

  const startScaleRecording = async () => {
    if (scaleRec) { stopDrill(true); return; }
    if (scaleRecStarting) return;
    if (isPlaying || isPaused) stopDrill(true);
    stopTakePlayback(true);
    scaleRecStarting = true;
    syncRecUI();
    setTakeStatus('mic');
    scaleRecSession = true;
    ensureAudioSession('play-and-record');
    let stream = null;
    let phase = 'input';
    try {
      stream = await openVoiceMic();
      phase = 'audio';
      // 拿到麦克风后重建音频引擎：手机在“只播放”模式下建的音频引擎接麦克风常常拿到静音，必须在边放边录模式下重新创建
      const oldCtx = sharedAudioCtx;
      sharedAudioCtx = null;
      if (oldCtx) oldCtx.close().catch(() => {});
      const ctx = ensureAudioCtx();
      await resumeMic(ctx);
      const micSrc = ctx.createMediaStreamSource(stream);
      const micMono = ctx.createGain();
      micMono.channelCount = 1;
      micMono.channelCountMode = 'explicit';
      micMono.channelInterpretation = 'speakers';
      const split = ctx.createChannelSplitter(2);
      const merger = ctx.createChannelMerger(3);
      const proc = ctx.createScriptProcessor(4096, 3, 1);
      const mute = ctx.createGain();
      mute.gain.value = 0;
      const tap = instrumentTap(ctx);
      micSrc.connect(micMono);
      micMono.connect(merger, 0, 0);
      tap.connect(split);
      split.connect(merger, 0, 1);
      split.connect(merger, 1, 2);
      merger.connect(proc);
      proc.connect(mute);
      mute.connect(ctx.destination);
      const r = {
        stream, ctx, tap, split, proc,
        nodes: [micSrc, micMono, split, merger, proc, mute],
        chunks: [[], [], []],
        frames: 0,
        peak: 0,
        blockPeak: 0,
        lastMeter: 0,
        maxFrames: Math.round(ctx.sampleRate * 360),
        title: takeTitle(),
      };
      proc.onaudioprocess = (e) => {
        // 自然结束后的短尾音仍需收集，避免延迟补偿时截断尾音；手动停止仍立即停止。
        if (scaleRec !== r) return;
        const ib = e.inputBuffer;
        for (let c = 0; c < 3; c++) r.chunks[c].push(new Float32Array(ib.getChannelData(c)));
        r.frames += ib.length;
        // 实时人声电平：让用户当场知道麦克风有没有收到声音
        const voice = ib.getChannelData(0);
        let pk = 0;
        for (let i = 0; i < voice.length; i += 4) {
          const a = Math.abs(voice[i]);
          if (a > pk) pk = a;
        }
        if (pk > r.peak) r.peak = pk;
        if (pk > r.blockPeak) r.blockPeak = pk;
        const now = performance.now();
        if (now - r.lastMeter > 300) {
          r.lastMeter = now;
          const zh = isZh();
          if (r.frames > r.ctx.sampleRate * 2.5 && r.peak < 0.002) {
            setTakeStatus('raw', zh ? '● 录音中 · 麦克风没有收到声音，请检查权限或是否静音' : '● Recording · No microphone signal. Check permission or mute.');
          } else {
            const db = r.blockPeak > 0 ? Math.max(-60, Math.round(20 * Math.log10(r.blockPeak))) : -60;
            const bars = '▮'.repeat(Math.max(1, Math.min(8, Math.round((db + 60) / 7.5))));
            setTakeStatus('raw', zh ? `● 录音中 · 人声 ${bars} ${db} dB · 练声曲播完自动停` : `● Recording · Voice ${bars} ${db} dB · Stops when the scale ends`);
          }
          r.blockPeak = 0;
        }
        if (!r.finalizing && r.frames >= r.maxFrames) stopDrill(true);
      };
      scaleRec = r;
      scaleRecStarting = false;
      setTakeStatus('rec');
      syncRecUI();
      startOrPauseDrill();
    } catch (e) {
      stream?.getTracks().forEach((t) => t.stop());
      scaleRecSession = false;
      scaleRecStarting = false;
      ensureAudioSession('playback');
      // 录音没启动成功时同样丢弃可能处于“边放边录”模式的引擎，保证键盘有声音
      if (stream && sharedAudioCtx) {
        const stale = sharedAudioCtx;
        sharedAudioCtx = null;
        stale.close().catch(() => {});
      }
      setTakeStatus('raw', micHint(e, isZh(), phase));
      syncRecUI();
    }
  };

  recTakeBtn?.addEventListener('click', startScaleRecording);
  alignEarlier?.addEventListener('click', () => setTakeAlign(takeAlignMs + 10));
  alignLater?.addEventListener('click', () => setTakeAlign(takeAlignMs - 10));
  alignReset?.addEventListener('click', () => setTakeAlign(defaultAlignMs));
  alignRange?.addEventListener('input', () => {
    takeAlignMs = normalizeTakeAlignMs(alignRange.value);
    syncAlignUI();
  });
  alignRange?.addEventListener('change', () => {
    const ms = normalizeTakeAlignMs(alignRange.value);
    takeAlignMs = Number.NaN;
    setTakeAlign(ms);
  });
  syncAlignUI();
  takePlayBtn?.addEventListener('click', () => {
    if (takeSrc) stopTakePlayback(true);
    else startTakePlayback();
  });
  takeSeek?.addEventListener('input', () => {
    takeOffset = (Number(takeSeek.value) / 1000) * takeDur();
    if (takeTime) takeTime.textContent = `${fmtSec(takeOffset)} / ${fmtSec(takeDur())}`;
    if (takeSrc) {
      stopTakePlayback(false);
      startTakePlayback();
    }
  });
  [[voiceVol, voiceVal], [pianoVol, pianoVal]].forEach(([input, out]) => {
    input?.addEventListener('input', () => { if (out) out.textContent = `${input.value}%`; });
    input?.addEventListener('change', () => renderTakeReview(false));
  });
  takeExportBtn?.addEventListener('click', () => {
    if (!lastMixBlob) return;
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(lastMixBlob);
    a.download = `VocoFix-scale-take-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.wav`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  });
  takeSaveBtn?.addEventListener('click', async () => {
    if (!lastTake || !lastMixBlob || lastTake.saved || typeof onSaveScaleTake !== 'function') return;
    takeSaveBtn.disabled = true;
    setTakeStatus('saving');
    try {
      const vocal = alignVocal(lastTake.vocal, lastTake.sampleRate, takeAlignMs / 1000);
      await onSaveScaleTake({
        vocal: { sampleRate: lastTake.sampleRate, length: vocal.length, numberOfChannels: 1, duration: vocal.length / lastTake.sampleRate, getChannelData: () => vocal },
        mixBlob: lastMixBlob,
        title: lastTake.title,
      });
      lastTake.saved = true;
      setTakeStatus('saved');
    } catch {
      takeSaveBtn.disabled = false;
      setTakeStatus('saveFail');
    }
  });
  syncRecUI();

  const renderAllDrillUI = () => {
    renderPatternTabs();
    renderScoreBar();
    renderDrillPiano();
    syncPresetHighlights();
    syncStatusAndButtons();
  };
  renderAllDrillUI();

  return {
    isCaptureBusy(){return Boolean(scaleRecSession||scaleRec||scaleRecStarting)},
    resetPlayback(){
      if(scaleRecSession||scaleRec||scaleRecStarting)return false;
      stopManualKeys();stopTakePlayback(true);
      if(isPlaying)stopDrill(false);
      const stale=sharedAudioCtx;sharedAudioCtx=null;closeAudioContext(stale);
      return true;
    },
    stopAll() {
      stopManualKeys();
      stopTakePlayback(true);
      if (isPlaying) stopDrill(false);
    },
    syncLang() {
      renderFreePiano();
      syncFreePlayedText();
      syncFreeSustainUI();
      syncToneUI();
      populateKeySelects();
      renderPatternTabs();
      renderScoreBar();
      renderDrillPiano();
      syncPresetHighlights();
        syncStatusAndButtons();
      syncRecUI();
      syncTakePlayBtn();
      syncAlignUI();
    },
  };
}
