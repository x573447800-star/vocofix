import { primeAudio, ensureAudioSession, getMic, makeRecorder, micHint, resumeMic, resumePlaybackContext, inspectInputTrack, holdWakeLock, releaseWakeLock, readOutputLatencySec, setMediaSession, clearMediaSession } from './mic.js?v=178';
// VocalCheck — Vocal FX Studio（完整中英双语支持 + 伴奏跟唱 RTL 硬件延迟自动对齐）
import { isZh } from './i18n.js?v=174';
// 纯 Web Audio 真实棚录效果链：压缩 + EQ空气感 + 立体声空间混响 + 双轨加厚(Double/Chorus) + 伴奏叠录 + A/B干湿对比 + 离线WAV导出

const PRESETS = {
  clean: {
    name: 'Clean Studio',
    reverb: 22,
    comp: 55,
    air: 20,
    dbl: 10,
    lofi: false,
  },
  pop: {
    name: 'Pop Radio',
    reverb: 38,
    comp: 78,
    air: 38,
    dbl: 35,
    lofi: false,
  },
  hall: {
    name: 'Big Hall',
    reverb: 75,
    comp: 60,
    air: 18,
    dbl: 45,
    lofi: false,
  },
  lofi: {
    name: 'Warm Lo-Fi',
    reverb: 32,
    comp: 70,
    air: -35,
    dbl: 15,
    lofi: true,
  },
  double: {
    name: 'Super Double',
    reverb: 45,
    comp: 72,
    air: 30,
    dbl: 85,
    lofi: false,
  },
};

// 生成丝滑棚录立体声脉冲响应（含 25ms 预延迟 + 30ms 平滑淡入，彻底消除砂纸白噪感与糊字头）
function createReverbImpulse(ctx, durationSec = 2.2, decay = 3.0) {
  const rate = ctx.sampleRate;
  const preDelaySamples = Math.floor(rate * 0.025);
  const fadeInSamples = Math.floor(rate * 0.030);
  const tailSamples = Math.floor(rate * durationSec);
  const length = preDelaySamples + tailSamples;
  const impulse = ctx.createBuffer(2, length, rate);

  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    let lpState = 0;
    for (let i = preDelaySamples; i < length; i++) {
      const idx = i - preDelaySamples;
      const fadeIn = idx < fadeInSamples ? idx / fadeInSamples : 1;
      const env = Math.pow(1 - idx / tailSamples, decay) * fadeIn;
      const white = Math.random() * 2 - 1;
      // 轻度一阶低通柔化脉冲响应高频，避免嘶嘶砂纸噪
      lpState = lpState * 0.55 + white * 0.45;
      data[i] = lpState * env * 0.65;
    }
  }
  return impulse;
}

// 构建专业棚录人声效果链（零卡带晃音、零金属梳状滤波、零白噪混响、零削波）
function buildVocalChain(ctx, params) {
  const input = ctx.createGain();
  const output = ctx.createGain();

  // 1. 低切高通滤波器（去 90Hz 以下喷麦/闷声）
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = params.lofi ? 320 : 90;

  // 2. Lo-Fi 或 温润空气感 EQ（克制增益，不刺耳）
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = params.lofi ? 3400 : 16500;

  const presence = ctx.createBiquadFilter();
  presence.type = 'peaking';
  presence.frequency.value = 3000;
  presence.Q.value = 1.0;
  presence.gain.value = (params.air / 50) * 3.0;

  const airShelf = ctx.createBiquadFilter();
  airShelf.type = 'highshelf';
  airShelf.frequency.value = 10000;
  airShelf.gain.value = (params.air / 50) * 3.2;

  // 3. 柔和自然棚录动态压缩
  const comp = ctx.createDynamicsCompressor();
  const compAmt = params.comp / 100;
  comp.threshold.value = -12 - compAmt * 18;
  comp.knee.value = 18;
  comp.ratio.value = 1.6 + compAmt * 3.2;
  comp.attack.value = 0.012;
  comp.release.value = 0.18;

  const makeup = ctx.createGain();
  makeup.gain.value = 0.92 + compAmt * 0.25;

  // 4. 宽声场棚录双轨加厚（Haas 黄金延迟 28ms/39ms + 极微 0.35Hz/0.35ms 调制，绝不跑调不发罐头音）
  const dblBandHp = ctx.createBiquadFilter();
  dblBandHp.type = 'highpass';
  dblBandHp.frequency.value = 280;
  const dblBandLp = ctx.createBiquadFilter();
  dblBandLp.type = 'lowpass';
  dblBandLp.frequency.value = 4800;

  const delayL = ctx.createDelay(0.1);
  const delayR = ctx.createDelay(0.1);
  delayL.delayTime.value = 0.028;
  delayR.delayTime.value = 0.039;

  const lfo = ctx.createOscillator();
  const lfoGainL = ctx.createGain();
  const lfoGainR = ctx.createGain();
  lfo.frequency.value = 0.35;
  lfoGainL.gain.value = 0.00035;
  lfoGainR.gain.value = -0.00035;
  lfo.connect(lfoGainL).connect(delayL.delayTime);
  lfo.connect(lfoGainR).connect(delayR.delayTime);
  lfo.start(0);

  const panL = ctx.createStereoPanner();
  const panR = ctx.createStereoPanner();
  panL.pan.value = -0.78;
  panR.pan.value = 0.78;

  const doubleGain = ctx.createGain();
  doubleGain.gain.value = (params.dbl / 100) * 0.28;

  // 5. 丝滑空间混响 + Abbey Road 滤波（280Hz 高通 + 4.8kHz 低通）
  const reverbPreHp = ctx.createBiquadFilter();
  reverbPreHp.type = 'highpass';
  reverbPreHp.frequency.value = 280;
  const reverbPreLp = ctx.createBiquadFilter();
  reverbPreLp.type = 'lowpass';
  reverbPreLp.frequency.value = 4800;

  const convolver = ctx.createConvolver();
  convolver.buffer = createReverbImpulse(ctx, 2.2, 3.0);
  const reverbWet = ctx.createGain();
  reverbWet.gain.value = (params.reverb / 100) * 0.48;

  const dryBus = ctx.createGain();
  dryBus.gain.value = 0.95;

  // 6. 总线防削波限制器
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -1.5;
  limiter.knee.value = 3;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.08;

  const rawBypassGain = ctx.createGain();
  const fxBusGain = ctx.createGain();
  rawBypassGain.gain.value = params.bypass ? 1 : 0;
  fxBusGain.gain.value = params.bypass ? 0 : 1;

  // 路由连接
  input.connect(rawBypassGain).connect(output);

  input.connect(hp).connect(lp).connect(presence).connect(airShelf).connect(comp).connect(makeup);
  makeup.connect(dryBus).connect(fxBusGain);
  makeup.connect(dblBandHp).connect(dblBandLp);
  dblBandLp.connect(delayL).connect(panL).connect(doubleGain);
  dblBandLp.connect(delayR).connect(panR).connect(doubleGain);
  doubleGain.connect(fxBusGain);
  makeup.connect(reverbPreHp).connect(reverbPreLp).connect(convolver).connect(reverbWet).connect(fxBusGain);
  fxBusGain.connect(limiter);
  limiter.connect(output);

  return {
    input,
    output,
    update(p) {
      hp.frequency.value = p.lofi ? 320 : 90;
      lp.frequency.value = p.lofi ? 3400 : 16500;
      presence.gain.value = (p.air / 50) * 3.0;
      airShelf.gain.value = (p.air / 50) * 3.2;
      const ca = p.comp / 100;
      comp.threshold.value = -12 - ca * 18;
      comp.ratio.value = 1.6 + ca * 3.2;
      makeup.gain.value = 0.92 + ca * 0.25;
      doubleGain.gain.value = (p.dbl / 100) * 0.28;
      reverbWet.gain.value = (p.reverb / 100) * 0.48;
      rawBypassGain.gain.value = p.bypass ? 1 : 0;
      fxBusGain.gain.value = p.bypass ? 0 : 1;
    },
    stopLfo() {
      try { lfo.stop(); } catch {}
    },
  };
}

// 棚录独立补偿区间；正值延后，负值提前。
export const clampStudioSyncMs = ms => Math.max(-1000, Math.min(300, Math.round((Number(ms) || 0) / 5) * 5));
export function estimateStudioSyncMs(ctx, track) {
  const output = readOutputLatencySec(ctx) || 0.04;
  let input = 0;
  try { input = Number(track?.getSettings?.()?.latency); } catch {}
  return clampStudioSyncMs(-1000 * (output + (input > 0 && input <= 0.5 ? input : 0.06)));
}
// 同一音频图内，麦克风干声和无声起点脉冲分别进入两个通道。
// 伴奏与脉冲同一时刻启动，从实际捕获到的脉冲位置截出人声，避免 MediaRecorder 启动时差。
export function createStudioClockCapture(ctx, stream, beat, volume, onBeatStart = () => {}) {
  const input = ctx.createMediaStreamSource(stream);
  const mono = ctx.createGain();
  mono.channelCount = 1; mono.channelCountMode = 'explicit'; mono.channelInterpretation = 'speakers';
  const merger = ctx.createChannelMerger(2);
  const processor = ctx.createScriptProcessor(4096, 2, 1);
  const backingSrc = beat ? ctx.createBufferSource() : null;
  const backingGain = beat ? ctx.createGain() : null;
  const marker = beat ? ctx.createBufferSource() : null;
  if (beat) {
    backingSrc.buffer = beat; backingGain.gain.value = volume;
    marker.buffer = ctx.createBuffer(1, 128, ctx.sampleRate);
    marker.buffer.getChannelData(0).fill(1);
  }
  // 脉冲只进入录音处理器，不进入可听扬声器，也不进入人声通道。
  input.connect(mono); mono.connect(merger, 0, 0);
  if (marker) marker.connect(merger, 0, 1);
  merger.connect(processor);
  // ScriptProcessor 的输出明确清零，直连可听设备以避免 WebKit 将零增益分支休眠。
  processor.connect(ctx.destination);
  if (backingSrc) backingSrc.connect(backingGain).connect(ctx.destination);
  let chunks = [], frames = 0, markerAt = beat ? -1 : 0, lastMeter = -1;
  let ready=false, notifyReady;
  const readySignal=new Promise(resolve=>{notifyReady=resolve});
  const clean = () => {
    processor.onaudioprocess = null;
    for (const src of [backingSrc, marker]) { try { src.stop(); } catch {} }
    for (const node of [input, mono, merger, processor, backingSrc, backingGain, marker]) {
      try { node.disconnect(); } catch {}
    }
  };
  const recorder = {
    state: 'inactive', backingSrc, backingGain, recordedBuffer: null, onstop: null, onerror: null, onlevel: null,
    async waitReady(timeoutMs=700) {
      if(ready)return true;
      let timer;
      try{return await Promise.race([readySignal,new Promise(resolve=>{timer=setTimeout(()=>resolve(false),timeoutMs)})])}
      finally{clearTimeout(timer)}
    },
    dispose(){if(this.state==='inactive')clean()},
    start() {
      this.state = 'recording';
      // 预检已经确认麦克风块到达。伴奏由音频时钟直接启动，不依赖后续 JS 回调。
      if(beat){const at=ctx.currentTime+0.15;marker.start(at);backingSrc.start(at);onBeatStart(at)}
    },
    stop() {
      if (this.state !== 'recording') return;
      this.state = 'inactive';
      clean();
      try {
        if (markerAt >= 0 && frames > markerAt) {
          const buffer = ctx.createBuffer(1, frames - markerAt, ctx.sampleRate);
          const out = buffer.getChannelData(0);
          let offset = 0, skip = markerAt;
          for (const chunk of chunks) {
            const cut = Math.min(skip, chunk.length); skip -= cut;
            const src = chunk.subarray(cut);
            out.set(src, offset); offset += src.length;
          }
          this.recordedBuffer = buffer;
        }
      } catch (error) {
        queueMicrotask(() => this.onerror?.(error));
        return;
      } finally { chunks = []; }
      queueMicrotask(() => this.onstop?.());
    }
  };
  processor.onaudioprocess = e => {
    // 永远不把麦克风或起点脉冲直接送到扬声器。
    e.outputBuffer?.getChannelData(0).fill(0);
    if(!ready){ready=true;notifyReady(true)}
    if (recorder.state !== 'recording') return;
    try {
      const buf = e.inputBuffer;
      const voice = new Float32Array(buf.getChannelData(0));
      const ref = buf.getChannelData(1);
      if (markerAt < 0) {
        const pos = ref.findIndex(x => x > 0.5);
        if (pos >= 0) markerAt = frames + pos;
      }
      chunks.push(voice); frames += voice.length;
      if (ctx.currentTime - lastMeter >= 0.25) {
        lastMeter = ctx.currentTime;
        let peak=0;
        for(let i=0;i<voice.length;i+=4)peak=Math.max(peak,Math.abs(voice[i]));
        recorder.onlevel?.(peak);
      }
      if (frames >= ctx.sampleRate * 600) recorder.stop();
    } catch (error) {
      recorder.state = 'inactive'; clean(); chunks = [];
      recorder.onerror?.(error);
    }
  };
  return recorder;
}

// 计算人声相对伴奏的样本级精确对齐计划（负 syncMs 裁剪跟唱录音前导硬件延迟 RTL，正 syncMs 延后人声）
export function computeVocalSyncPlan(syncMs, vocalDuration = 0, beatPresent = true, beatOffsetSec = 0) {
  const effectiveShiftSec = beatPresent ? (clampStudioSyncMs(syncMs) / 1000) : 0;
  const targetOffsetInVocal = beatOffsetSec - effectiveShiftSec;
  if (targetOffsetInVocal >= 0) {
    return {
      shiftSec: effectiveShiftSec,
      vocalDelaySec: 0,
      vocalOffsetSec: vocalDuration > 0 ? Math.min(targetOffsetInVocal, Math.max(0, vocalDuration - 0.002)) : targetOffsetInVocal,
    };
  }
  return {
    shiftSec: effectiveShiftSec,
    vocalDelaySec: -targetOffsetInVocal,
    vocalOffsetSec: 0,
  };
}

// 将 AudioBuffer 编码为标准 16-bit PCM WAV Blob
export function mixDuration(vocal, beat, settings) {
  const tail = settings.bypass ? 0 : settings.reverb ? 2.25 : 0.1;
  const shiftSec = beat ? clampStudioSyncMs(settings?.syncMs) / 1000 : 0;
  const vocalEnd = vocal ? Math.max(0, vocal.duration + shiftSec) + tail : 0;
  return Math.max(vocalEnd, beat?.duration || 0);
}

// 分析回放专用增益：使用完整的已解码原声，峰值保护，原始 AudioBuffer 不修改。
// 超长文件不额外分配大块 PCM，以避免手机内存压力；保留完整原文件回听。
export function createLouderReportPreview(buffer, maxSamples=12000000) {
  const n=buffer?.length||0, ch=buffer?.numberOfChannels||0;
  if(n<1||ch<1||n*ch>maxSamples)return null;
  let peak=0;
  for(let c=0;c<ch;c++){
    const src=buffer.getChannelData(c);
    for(let i=0;i<n;i++)peak=Math.max(peak,Math.abs(src[i]));
  }
  if(!Number.isFinite(peak)||peak<1e-5)return null;
  const gain=Math.max(1,Math.min(4,0.95/peak));
  if(gain<1.05)return null;
  const scaled=[];
  for(let c=0;c<ch;c++){
    const src=buffer.getChannelData(c), out=new Float32Array(n);
    for(let i=0;i<n;i++)out[i]=src[i]*gain;
    scaled.push(out);
  }
  return {gain,blob:encodeWav({length:n,sampleRate:buffer.sampleRate,numberOfChannels:ch,getChannelData:c=>scaled[c]})};
}
// 录下的人声仅在回听和导出时增强，原 AudioBuffer 保持原样。
export function studioVocalBoost(buffer){
  if(!buffer||!buffer.length)return 1;
  let peak=0;
  for(let c=0;c<buffer.numberOfChannels;c++){
    const data=buffer.getChannelData(c);
    for(let i=0;i<data.length;i++)peak=Math.max(peak,Math.abs(data[i]));
  }
  return peak<.001||!Number.isFinite(peak)?1:Math.max(1,Math.min(2,.85/peak));
}
// 组合总线峰值保护：低于 .85 保持原样，超过时平滑限制，避免数字满幅硬削波。
function studioMixOutput(ctx){
  const master=ctx.createWaveShaper();
  const curve=new Float32Array(2049);
  for(let i=0;i<curve.length;i++){
    const x=2*i/(curve.length-1)-1, a=Math.abs(x);
    curve[i]=Math.sign(x)*(a<=.85?a:.85+.13*Math.tanh((a-.85)/.13));
  }
  master.curve=curve;master.connect(ctx.destination);return master;
}

export function encodeWav(audioBuffer) {
  const numCh = audioBuffer.numberOfChannels;
  const sr = audioBuffer.sampleRate;
  const len = audioBuffer.length;
  const bytesPerSample = 2;
  const blockAlign = numCh * bytesPerSample;
  const dataSize = len * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numCh, true);
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const channels = [];
  for (let c = 0; c < numCh; c++) channels.push(audioBuffer.getChannelData(c));
  let peak = 1;
  for (const channel of channels) {
    for (let i=0; i<len; i++) peak = Math.max(peak, Math.abs(channel[i]));
  }
  let offset = 44;
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < numCh; c++) {
      const sample = Math.max(-1, Math.min(1, channels[c][i] / peak));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

// 单调时钟计算界面录制时长，不依赖音量回调或伴奏。
export function formatStudioElapsed(ms) {
  const seconds=Math.max(0,Math.floor((Number.isFinite(ms)?ms:0)/1000));
  return String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');
}
export function initVolocoStudio() {
  const recBtn = document.getElementById('fxRecordBtn');
  const vocalUpload = document.getElementById('fxVocalUpload');
  const vocalImportBtn = document.getElementById('fxVocalImportBtn');
  const beatUpload = document.getElementById('fxBeatUpload');
  const playBtn = document.getElementById('fxPlayBtn');
  const abBtn = document.getElementById('fxAbBtn');
  const exportBtn = document.getElementById('fxExportBtn');
  const statusEl = document.getElementById('fxStatus');
  const vocalNameEl = document.getElementById('fxVocalName');
  const beatNameEl = document.getElementById('fxBeatName');
  const clearVocalBtn = document.getElementById('fxClearVocalBtn');
  const clearBeatBtn = document.getElementById('fxClearBeatBtn');

  const reverbEl = document.getElementById('fxReverb');
  const compEl = document.getElementById('fxComp');
  const airEl = document.getElementById('fxAir');
  const dblEl = document.getElementById('fxDouble');
  const vocalVolEl = document.getElementById('fxVocalVol');
  const vocalSyncEl = document.getElementById('fxVocalSync');
  const vocalSyncValEl = document.getElementById('fxVocalSyncVal');
  const beatVolEl = document.getElementById('fxBeatVol');

  if (!recBtn) return;

  const state = {
    preset: 'pop',
    reverb: 38,
    comp: 78,
    air: 38,
    dbl: 35,
    lofi: false,
    bypass: false,
    vocalVol: 1.0,
    beatVol: 0.65,
    syncMs: 0,
    autoSyncMs: 0,
  };

  let vocalBuffer = null,recordingGain=1;
  let beatBuffer = null;
  let isRec = false, epoch = 0, customTake = false, exporting = false;
  let recordStarting = false, processingTake = false, importingVocal = false;
  const studioBusy = () => isRec || recordStarting || processingTake || importingVocal;
  async function decode(blob) {
    let data;
    try { data = await blob.arrayBuffer(); }
    catch {
      data = await new Promise((resolve,reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error || Error('read failed'));
        reader.readAsArrayBuffer(blob);
      });
    }
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    try {
      // 同时兼容旧 WebKit 回调式和现代 Promise 式解码。
      return await new Promise((resolve,reject) => {
        const result = ctx.decodeAudioData(data,resolve,reject);
        if (result?.then) result.then(resolve,reject);
      });
    } finally { try { await ctx.close(); } catch {} }
  }
  let recStream = null;
  let mediaRec = null;
  let recBeatCtx = null;
  let recBeatSrc = null, recBeatGain = null;

  let playCtx = null;
  let vocalSrc = null;
  let beatSrc = null;
  let vocalGainNode = null;
  let beatGainNode = null;
  let activeChain = null;
  let isPlaying = false;

  const syncLabels = () => {
    const revStr = `${state.reverb}%`;
    const compStr = `${state.comp}%`;
    const airStr = `${state.air >= 0 ? '+' : ''}${state.air}`;
    const dblStr = `${state.dbl}%`;
    document.getElementById('fxReverbVal').textContent = revStr;
    document.getElementById('fxCompVal').textContent = compStr;
    document.getElementById('fxAirVal').textContent = airStr;
    document.getElementById('fxDoubleVal').textContent = dblStr;

    document.getElementById('fxVocalVolVal').textContent = vocalVolEl.value + '%';
    document.getElementById('fxBeatVolVal').textContent = beatVolEl.value + '%';
    if (vocalSyncValEl) {
      const ms = Math.round(state.syncMs);
      const autoTag = ms !== 0 && ms === state.autoSyncMs ? (isZh() ? ' · 自动' : ' · auto') : '';
      vocalSyncValEl.textContent = `${ms > 0 ? '+' : ''}${ms} ms${autoTag}`;
    }
    abBtn.setAttribute('aria-pressed',String(!state.bypass));
    if (activeChain) activeChain.update(state);
    if (vocalGainNode) vocalGainNode.gain.value = state.vocalVol*recordingGain;
    if (beatGainNode) beatGainNode.gain.value = state.beatVol;
    if (recBeatGain) recBeatGain.gain.value = state.beatVol;
  };

  const applyPreset = (key, autoPlay = false) => {
    const p = PRESETS[key];
    if (!p) return;
    state.preset = key;
    state.bypass = false;
    state.reverb = p.reverb;
    state.comp = p.comp;
    state.air = p.air;
    state.dbl = p.dbl;
    state.lofi = p.lofi;
    reverbEl.value = p.reverb;
    compEl.value = p.comp;
    airEl.value = p.air;
    dblEl.value = p.dbl;

    if (abBtn) abBtn.textContent = isZh() ? '效果：开' : 'Effect: On';

    document.querySelectorAll('.fx-preset-btn').forEach((b) => {
      const active = b.getAttribute('data-preset') === key;
      b.setAttribute('aria-pressed',String(active));
      b.classList.toggle('suno-cta', active);
    });
    syncLabels();
    if (!isRec && autoPlay && (vocalBuffer || beatBuffer) && !isPlaying) startPlayback();
  };

  document.querySelectorAll('.fx-preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => applyPreset(btn.getAttribute('data-preset'), true));
  });

  reverbEl.addEventListener('input', () => { state.reverb = Number(reverbEl.value); syncLabels(); });
  compEl.addEventListener('input', () => { state.comp = Number(compEl.value); syncLabels(); });
  airEl.addEventListener('input', () => { state.air = Number(airEl.value); syncLabels(); });
  dblEl.addEventListener('input', () => { state.dbl = Number(dblEl.value); syncLabels(); });
  vocalVolEl.addEventListener('input', () => { state.vocalVol = Number(vocalVolEl.value) / 100; syncLabels(); });
  if (vocalSyncEl) {
    vocalSyncEl.addEventListener('input', () => {
      state.syncMs = clampStudioSyncMs(vocalSyncEl.value);
      syncLabels();
    });
    vocalSyncEl.addEventListener('change', () => {
      if (isPlaying && vocalBuffer && beatBuffer) startPlayback(false, 0);
    });
    vocalSyncEl.addEventListener('dblclick', () => {
      state.syncMs = state.autoSyncMs || 0;
      vocalSyncEl.value = String(state.syncMs);
      syncLabels();
      if (isPlaying && vocalBuffer && beatBuffer) startPlayback(false, 0);
    });
  }
  beatVolEl.addEventListener('input', () => { state.beatVol = Number(beatVolEl.value) / 100; syncLabels(); });

  abBtn.addEventListener('click', () => {
    const zh = isZh();
    state.bypass = !state.bypass;
    // 原声 / 效果 一键对比
    abBtn.textContent = zh
      ? (state.bypass ? '效果：关（原声）' : '效果：开')
      : (state.bypass ? 'Effect: Off (dry)' : 'Effect: On');
    syncLabels();
  });

  // Backing tracks stay in this browser. Store audio only, never the original video.
  const tr=(a,b)=>isZh()?a:b;
  const clock=s=>Math.floor(s/60)+':'+String(Math.floor(s%60)).padStart(2,'0');
  const picker=document.createElement('dialog');
  picker.id='vfBeatDialog';
  picker.setAttribute('aria-labelledby','vfBeatHeading');
  document.body.append(picker);
  const css=document.createElement('style');
  css.textContent=`
  #vfBeatDialog{box-sizing:border-box;position:fixed;inset:0;margin:auto;width:min(430px,94vw);max-height:80vh;max-height:80dvh;overflow:auto;overscroll-behavior:contain;border-radius:23px;padding:20px;border:1px solid #8884;background:#191923;color:#faf9ff;box-shadow:0 18px 75px #0004;font:14px/1.5 system-ui}
  #vfBeatDialog:not([open]),#vfTrack[hidden]{display:none!important}
  #vfBeatDialog::backdrop{background:#10102288;backdrop-filter:blur(5px)}
  html.theme-light #vfBeatDialog{background:#faf9ff;color:#201936}
  #vfBeatDialog header,#vfTrack footer,#vfBeatDialog .vfRow{display:flex;align-items:center;justify-content:space-between;gap:8px}
  #vfBeatDialog header{margin-bottom:12px}
  #vfBeatDialog h2{font-weight:700;font-size:19px;margin:0}
  #vfBeatDialog button,#vfTrack button{cursor:pointer;min-height:44px;border:0;border-radius:12px;padding:8px 12px;color:inherit;background:#9987ef1c;font-weight:600;font-size:14px}
  #vfBeatDialog .vfPick{display:block;text-align:left;width:100%;margin:8px 0;padding:13px 15px;overflow-wrap:anywhere;min-width:0}
  #vfBeatDialog button:hover,#vfTrack button:hover{background:#9473fe33}
  #vfBeatDialog small,#vfBeatDialog p{display:block;font-size:12px;font-weight:400;opacity:.79;margin:4px 0 0;line-height:1.6}
  #vfBeatDialog .vfLead,#vfTrack .vfLead{background:#6741ca;color:white}
  #vfBeatDialog .vfLead:hover,#vfTrack .vfLead:hover{background:#5632b8}
  #vfBeatDialog .vfRow>button+button{flex-shrink:0}
  #vfQuick{font-size:13px;margin:12px 0;min-width:0}
  #vfQuick .vfAdd{display:block;min-height:44px;width:100%;border-radius:12px;background:#6641c7;color:white;font-weight:650;cursor:pointer;padding:8px}
  #vfQuick>small{display:block;line-height:1.55;margin-top:6px;opacity:.8}
  .vfSongs{min-width:0;max-width:100%}
  .vfSongs .vfCaption{display:flex;align-items:center;justify-content:space-between;font-size:13px;font-weight:600;margin-top:5px}
  .vfSongs .vfCaption button{cursor:pointer;min-height:40px;padding:6px 10px;color:inherit}
  #vfQuick .vfSong,#vfBeatDialog .vfSong{width:100%;min-width:0;display:flex;align-items:center;gap:12px;text-align:left;min-height:44px;padding:8px 12px;border-radius:10px;margin:4px 0;background:#8b70ed17;color:inherit;cursor:pointer}
  .vfSong span{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .vfSong small{font-variant-numeric:tabular-nums;opacity:.8}
  #vfQuick[aria-disabled=true]{opacity:.5;pointer-events:none}
  #vfTrack{margin:12px 0;min-width:0}
  #vfTrack footer{flex-wrap:wrap;padding:0;border:0;margin:6px 0}
  #vfTrack output{font:12px ui-monospace,monospace}
  #vfTrack canvas{width:100%;height:54px;display:block;border-radius:10px;background:#9480ef12}
  #vfTrack input{width:100%;display:block;margin:0;min-height:28px;accent-color:#784de0}
  #vfTrack button:disabled{opacity:.45}
  @media(max-width:540px){#vfBeatDialog{margin:auto auto 0;width:100%;max-width:none;border-radius:24px 24px 0 0;padding:18px 18px max(24px,env(safe-area-inset-bottom))}}
  `;
  document.head.append(css);
  const make=(tag,txt='',cls='')=>{const el=document.createElement(tag);el.textContent=txt;el.className=cls;return el};
  const button=(txt,fn,cls='')=>{const b=make('button',txt,cls);b.type='button';b.onclick=fn;return b};
  const oldLabel=beatUpload.closest('label');
  const launcher=document.getElementById('vfBeatLauncher')||button('',()=>openPicker(),oldLabel?.className||'');
  if(oldLabel)oldLabel.replaceWith(launcher);
  launcher.onclick=e=>{e.preventDefault();e.stopPropagation();openPicker()};
  launcher.setAttribute('aria-haspopup','dialog');
  launcher.disabled=false;
  const video=make('input');video.type='file';video.accept='video/*,.mov,.mp4,.m4v';
  // iOS treats audio/* and some extensions (notably .webm) as movie capture.
  beatUpload.accept='audio/mpeg,audio/mp4,audio/x-m4a,audio/wav,audio/x-wav,audio/aac,audio/flac,audio/aiff,audio/x-aiff,audio/x-caf,audio/ogg';
  beatUpload.multiple=true;
  const unfiltered=make('input');unfiltered.type='file'; // no accept: include uncommon file types
  unfiltered.multiple=true;
  for(const input of [beatUpload,video,unfiltered]){input.hidden=true;input.style.display='none';document.body.append(input)}
  const track=make('section');track.id='vfTrack';track.hidden=true;
  const wave=make('canvas');wave.width=900;wave.height=108;wave.setAttribute('aria-hidden','true');
  const seek=make('input');seek.type='range';seek.min='0';seek.step='0.01';seek.value='0';
  const time=make('output'),controls=make('footer');
  const listen=button('',()=>{if(isPlaying)stopPlayback();else startPlayback(true,Number(seek.value))},'vfLead');
  const replace=button('',()=>openPicker());
  controls.append(listen,time,replace);track.append(wave,seek,controls);
  let originalBeat=null,loopA=0,loopB=0,loopOn=false,transforming=false;
  const tools=make('div','','vfFlex'),speed=make('select'),keyShift=make('select');
  for(const v of [0.6,0.75,0.9,1,1.1,1.25])speed.add(new Option(v+'×',v));
  for(let n=-6;n<=6;n++)keyShift.add(new Option((n>0?'+':'')+n+' ♫',n));
  speed.value='1';keyShift.value='0';
  const applyBeat=button('',async()=>{
    if(isRec||transforming||!originalBeat)return;
    const base=originalBeat,token=importId;
    stopPlayback();transforming=true;labels();
    statusEl.textContent=tr('处理中…','Processing…');
    try{
      const result=await transformBacking(base,+speed.value,+keyShift.value,()=>base===originalBeat&&token===importId&&!isRec);
      if(base!==originalBeat||token!==importId||isRec||!result)return;
      stopPlayback();beatBuffer=result;resetLoop();showWave();
      statusEl.textContent=tr('伴奏已更新，原文件不变。','Backing updated. Original file unchanged.');
    }catch{statusEl.textContent=tr('请使用较短的伴奏片段','Try a shorter backing track.')}
    finally{transforming=false;labels()}
  });
  const setA=button('A',()=>{const at=+seek.value;stopPlayback();loopA=at;loopOn=false;showLoop()});
  const setB=button('B',()=>{const at=+seek.value;stopPlayback();loopB=at;loopOn=false;showLoop()});
  const cycle=button('',()=>{
    if(loopOn){loopOn=false;stopPlayback();showLoop();return}
    if(loopB-loopA<.3){statusEl.textContent=tr('拖动进度条，先设 A 再设 B，至少相隔 0.3 秒。','Scrub to A and B at least 0.3s apart.');return}
    loopOn=true;showLoop();startPlayback(true,loopA);
  });
  function showLoop(){
    setA.textContent='A '+clock(loopA);setB.textContent='B '+clock(loopB);
    cycle.textContent=loopOn?tr('取消循环','Loop off'):tr('循环试听','Loop A–B');
  }
  function resetLoop(){loopOn=false;loopA=0;loopB=beatBuffer.duration;showLoop()}
  tools.append(speed,keyShift,applyBeat,setA,setB,cycle);track.append(tools);
  const quick=make('section');quick.id='vfQuick';
  const direct=button('',()=>{if(!isRec){unfiltered.value='';unfiltered.click()}},'vfAdd');
  const recent=make('div','','vfSongs');
  const library=button('',()=>openPicker('all'));library.id='vfLibraryLink';
  quick.append(direct,library,recent);
  const narrow=window.matchMedia('(max-width:720px),(hover:none) and (max-height:500px)');
  function placeImport(){
    if(narrow.matches)launcher.before(direct);
    else quick.prepend(direct);
  }
  placeImport();
  narrow.addEventListener?.('change',()=>{placeImport();labels()});
  beatNameEl.parentElement.parentElement.after(quick);
  document.getElementById('vfAdvanced').append(track);
  const monitor=document.getElementById('vfStudioMonitor'), monitorBar=document.getElementById('vfStudioProgress'), monitorTime=document.getElementById('vfStudioTime');
  let revision=0;
  async function recentSongs(target,limit){
    const token=++revision;
    target.datasetToken=token;
    try{
      const rows=await catalog('readonly',s=>s.getAll());
      if(target.datasetToken!==token)return;
      target.replaceChildren();
      if(!rows.length)return;
      rows.sort((a,b)=>b.used-a.used);
      const caption=make('div',tr('最近使用','Recently used'),'vfCaption');
      caption.append(button(tr('全部','All')+' ('+rows.length+')',()=>openPicker('all')));
      target.append(caption);
      for(const row of rows.slice(0,limit)){
        const song=button('',()=>{
          if(isRec)return;
          if(picker.open)picker.close();
          return loadBeat(row.audio,false,row);
        },'vfSong');
        song.append(make('span',row.name),make('small',clock(row.duration)));
        target.append(song);
      }
    }catch{target.replaceChildren()}
  }
  recentSongs(recent,3);
  window.addEventListener('pageshow',()=>recentSongs(recent,3));
  let peaks=[],frame=0,importId=0,listId=0;
  function labels(){
    direct.textContent=narrow.matches?tr('＋ 选伴奏','＋ Add beat'):tr('＋ 从文件导入','＋ Import files');
    library.textContent=tr('我的曲库','Library');library.disabled=isRec;
    applyBeat.textContent=tr('应用速度与升降调','Apply tempo & key');
    keyShift.setAttribute('aria-label',tr('移调半音','Semitones'));speed.setAttribute('aria-label',tr('速度','Tempo'));
    for(const n of [applyBeat,speed,keyShift,setA,setB,cycle])n.disabled=isRec||transforming;
    showLoop();
    direct.disabled=isRec;quick.setAttribute('aria-disabled',String(isRec));
    launcher.textContent=narrow.matches?tr('导入伴奏','Import backing'):beatBuffer?tr('伴奏库 / 更换','Library / Replace'):tr('导入伴奏 · 曲库','Import / Library');
    listen.textContent=isPlaying?tr('暂停','Pause'):tr('试听伴奏','Play beat');
    replace.textContent=tr('更换','Replace');
    seek.setAttribute('aria-label',tr('伴奏播放位置','Backing track position'));
    for(const el of [launcher,listen,seek,replace])el.disabled=studioBusy();
    track.hidden=!beatBuffer;monitor.hidden=!beatBuffer;
  }
  new MutationObserver(()=>{labels();recentSongs(recent,3)}).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
  labels();
  function progress(seconds){
    if(!beatBuffer)return;
    const d=beatBuffer.duration;
    seek.value=String(Math.max(0,Math.min(d,seconds)));
    time.textContent=clock(+seek.value)+' / '+clock(d);
    monitorBar.max=d;monitorBar.value=+seek.value;monitorTime.textContent=time.textContent;
    const ctx=wave.getContext('2d');ctx.clearRect(0,0,900,108);
    peaks.forEach((h,i)=>{ctx.fillStyle=i<seconds/d*150?'#9771f5':'#1198ac';ctx.fillRect(i*6,54-h,4,h*2)});
  }
  function showWave(){
    const data=beatBuffer.getChannelData(0);
    peaks=Array.from({length:150},(_,i)=>{
      let peak=0;
      const end=Math.floor((i+1)*data.length/150);
      for(let n=Math.floor(i*data.length/150);n<end;n+=4)peak=Math.max(peak,Math.abs(data[n]));
      return Math.min(51,Math.max(2,peak*51));
    });
    seek.max=String(beatBuffer.duration);progress(0);
    // 首屏进度及音量直接可见，不再导入后自动展开高级区。
  }
  function follow(ctx,start,offset=0){
    cancelAnimationFrame(frame);
    let last=-1;
    const draw=()=>{
      if(!beatBuffer||ctx.state==='closed')return;
      let pos=offset+Math.max(0,ctx.currentTime-start);
      if(beatSrc?.loop&&pos>=beatSrc.loopEnd)pos=beatSrc.loopStart+(pos-beatSrc.loopStart)%(beatSrc.loopEnd-beatSrc.loopStart);
      if(Math.abs(pos-last)>.06){progress(pos);last=pos}
      if(pos<beatBuffer.duration||beatSrc?.loop)frame=requestAnimationFrame(draw);
    };
    draw();
  }
  seek.oninput=()=>{const pos=+seek.value;if(isPlaying)stopPlayback();progress(pos)};
  seek.onchange=()=>{if(!isRec&&beatBuffer)startPlayback(true,+seek.value)};
  function catalog(mode,operation){
    return new Promise((resolve,reject)=>{
      const req=indexedDB.open('vocofix-backing-tracks',1);
      req.onupgradeneeded=()=>req.result.createObjectStore('tracks',{keyPath:'id'});
      req.onerror=()=>reject(req.error);req.onblocked=()=>reject(Error('storage'));
      req.onsuccess=()=>{
        const db=req.result;
        try{
          const tx=db.transaction('tracks',mode);
          const result=operation(tx.objectStore('tracks'));
          tx.oncomplete=()=>resolve(result.result);
          tx.onabort=()=>reject(tx.error);
        }catch(e){reject(e)}finally{db.close()}
      };
    });
  }
  function openPicker(page='home'){
    if(isRec)return;
    if(isPlaying)stopPlayback();
    const current=++listId;
    const title=make('h2',page==='home'?tr('导入伴奏','Import backing track'):page==='recent'?tr('最近使用','Recently used'):tr('我的伴奏库','My backing tracks'));
    title.id='vfBeatHeading';
    const head=make('header');
    if(page!=='home')head.append(button(tr('返回','Back'),()=>openPicker()));
    const close=button('×',()=>picker.close());close.setAttribute('aria-label',tr('关闭','Close'));
    head.append(title,close);picker.replaceChildren(head);
    if(!picker.open)picker.showModal();
    picker.scrollTop=0;
    const option=(a,b,fn,cls='')=>{const el=button(a,fn,'vfPick '+cls);el.append(make('small',b));return el};
    const choose=input=>{picker.close();input.value='';input.click()};
    if(page==='home'){
      const top=make('div','','vfSongs');
      recentSongs(top,3);
      picker.append(top,
      option(tr('从文件导入（可多选）','Import files'),tr('浏览 → 我的 iPhone 或 iCloud 云盘','Browse → On My iPhone or iCloud Drive'),()=>choose(unfiltered),'vfLead'),
      option(tr('仅显示常用音频格式','Filter audio files'),'MP3 · M4A · WAV · AAC',()=>choose(beatUpload)),
        option(tr('从视频提取音频','Extract audio from video'),tr('选择带声音的 MP4 或 MOV，兼容性取决于浏览器','MP4 or MOV with audio, where supported'),()=>choose(video)),
        option(tr('最近使用','Recently used'),tr('最近导入的 5 首，不含手机里的其他文件','Open the last 5 tracks'),()=>openPicker('recent')),
        option(tr('我的伴奏库','My backing tracks'),tr('仅显示导入过的伴奏，可试听或移除','Find, preview or remove saved tracks'),()=>openPicker('all')),
        make('p',tr('导入后自动保存在本机浏览器，只保存音频。清除网站数据会移除伴奏，请保留原文件。','Audio is saved in this browser only. Clearing site data removes it. Keep your originals.')));
      return;
    }
    const list=make('div');list.append(make('p',tr('正在读取…','Loading…')));picker.append(list);
    catalog('readonly',s=>s.getAll()).then(rows=>{
      if(current!==listId)return;
      list.replaceChildren();
      if(!rows.length){list.append(make('p',tr('还没有伴奏。导入后会自动保存在这里。','Import your first track to see it here.')),button(tr('导入伴奏','Import'),()=>openPicker()));return}
    rows.sort((a,b)=>b.used-a.used);
    const search=make('input'),favorites=make('input'),starLabel=make('label',tr('仅收藏 ','Favorites ')),box=make('div');
    search.type='search';search.placeholder=tr('搜索曲名或分类','Search tracks or tags');
    favorites.type='checkbox';starLabel.append(favorites);list.append(search,starLabel,box);
    function display(){
    box.replaceChildren();
    for(const row of rows.slice(0,page==='recent'?5:rows.length)){
      if((favorites.checked&&!row.star)||!(row.name+' '+(row.tag||'')).toLowerCase().includes(search.value.toLowerCase()))continue;
        const line=make('div','','vfRow');
        const select=option(row.name,clock(row.duration)+' · '+new Date(row.used).toLocaleDateString(),()=>{
          picker.close();loadBeat(row.audio,false,row);
        });
        const remove=button(tr('移除','Remove'),async()=>{
          if(!confirm(tr('从本机伴奏库移除「','Remove “')+row.name+tr('」？原文件不受影响。','” from this browser? The original stays intact.')))return;
          try{await catalog('readwrite',s=>s.delete(row.id));recentSongs(recent,3);if(current===listId&&picker.open)openPicker(page)}
          catch{remove.textContent=tr('移除失败','Failed')}
        });
      const star=button(row.star?'★':'☆',()=>update({star:!row.star}));
      star.setAttribute('aria-label',tr('收藏或取消收藏','Toggle favorite'));
      const category=button(row.tag||tr('分类','Tag'),()=>{const v=prompt(tr('分类名称','Tag'),row.tag||'');if(v!==null)update({tag:v.trim().slice(0,20)})});
      async function update(fields){
        try{await catalog('readwrite',s=>s.put({...row,...fields}));Object.assign(row,fields);display()}
        catch{statusEl.textContent=tr('未能保存','Could not save')}
      }
      line.append(select,star,category,remove);box.append(line);
    }
    if(!box.childElementCount)box.append(make('p',tr('未找到曲目','No matches')));
    }
    search.oninput=favorites.onchange=display;display();
    }).catch(()=>list.textContent=tr('本机存储不可用，仍可直接从文件导入。','Local storage unavailable. You can still import files.'));
  }
  picker.addEventListener('click',e=>{if(e.target!==picker)return;const r=picker.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)picker.close()});
  picker.addEventListener('close',()=>{if(!picker.open){listId++;picker.replaceChildren()}});
  // For ordinary MP4/MOV, copy only the sound chunks. Preserve the AAC sample
  // descriptions and timing, rewriting offsets into a compact audio-only mdat.
  async function audioOnly(file){
    const type=(a,i)=>String.fromCharCode(...a.subarray(i,i+4));
    let pos=0,moov;
    while(pos+8<=file.size){
      const header=new Uint8Array(await file.slice(pos,pos+16).arrayBuffer());
      const view=new DataView(header.buffer);
      let size=view.getUint32(0);
      if(size===1)size=Number(view.getBigUint64(8));
      if(size<8||size>file.size-pos)break;
      if(type(header,4)==='moov'){
        if(size>32*1024*1024)throw Error('metadata');
        moov=new Uint8Array(await file.slice(pos,pos+size).arrayBuffer());break;
      }
      pos+=size;
    }
    if(!moov)throw Error('container');
    const v=new DataView(moov.buffer),u=i=>v.getUint32(i);
    function children(box){
      const out=[];
      for(let i=box.i+8;i+8<=box.end;){
        const len=u(i);
        if(len<8||i+len>box.end)throw Error('box');
        out.push({i,end:i+len,key:type(moov,i+4)});i+=len;
      }
      return out;
    }
    const child=(b,k)=>children(b).find(x=>x.key===k);
    const root={i:0,end:moov.length};
    let sound;
    for(const item of children(root)){
      if(item.key==='mvex')throw Error('fragmented');
      if(item.key!=='trak')continue;
      const mdia=child(item,'mdia'),hdlr=child(mdia,'hdlr');
      if(!sound&&hdlr&&type(moov,hdlr.i+16)==='soun')sound=mdia;
      else moov.set([102,114,101,101],item.i+4);
    }
    if(!sound)throw Error('no sound');
    const table=child(child(sound,'minf'),'stbl');
    const offsets=child(table,'stco')||child(table,'co64');
    const sizes=child(table,'stsz'),runs=child(table,'stsc');
    const stride=offsets.key==='co64'?8:4, count=u(offsets.i+12), n=u(runs.i+12);
    const fixed=u(sizes.i+12),samples=u(sizes.i+16);
    if(!count||count>100000||!n||!samples||samples>5000000||
       offsets.i+16+stride*count>offsets.end||runs.i+16+12*n>runs.end||
       (!fixed&&sizes.i+20+samples*4>sizes.end))throw Error('tables');
    const ftyp=new Uint8Array([0,0,0,24,102,116,121,112,77,52,65,32,0,0,0,0,105,115,111,109,109,112,52,50]);
    let idx=0,run=0,total=0;
    const chunks=[];
    for(let c=0;c<count;c++){
      if(run+1<n&&u(runs.i+16+(run+1)*12)<=c+1)run++;
      const qty=u(runs.i+20+run*12);
      if(!qty||idx+qty>samples)throw Error('samples');
      let length=0;
      for(let j=0;j<qty;j++,idx++)length+=fixed||u(sizes.i+20+idx*4);
      const at=offsets.i+16+c*stride;
      const start=stride===4?u(at):Number(v.getBigUint64(at));
      if(start+length>file.size||total+length>256*1024*1024)throw Error('bounds');
      const target=ftyp.length+moov.length+8+total;
      if(stride===4)v.setUint32(at,target);else v.setBigUint64(at,BigInt(target));
      chunks.push(file.slice(start,start+length));total+=length;
    }
    if(idx!==samples)throw Error('incomplete');
    const mdat=new Uint8Array([0,0,0,0,109,100,97,116]);
    new DataView(mdat.buffer).setUint32(0,total+8);
    return new Blob([ftyp,moov,mdat,...chunks],{type:'audio/mp4'});
  }
  async function loadBeat(file,fromVideo=false,saved=null,storeOnly=false){
    if(!file||isRec)return;
    const job=++importId,session=epoch;
    const active=()=>job===importId&&session===epoch&&!isRec;
    stopPlayback();
    const name=saved?.name||file.name;
    statusEl.textContent=fromVideo?tr('正在提取视频音频…','Extracting audio…'):tr('正在读取伴奏…','Loading track…');
    let audio,extracted;
    try{
      if(fromVideo){
        try{extracted=await audioOnly(file);audio=await decode(extracted)}
        catch{extracted=null;if(file.size>150*1024*1024)throw Error('size')}
      }
      if(!active())return;
      if(!audio)audio=await decode(file);
      if(!audio?.duration)throw Error('empty');
    }catch{
      if(active())statusEl.textContent=fromVideo?tr('未能提取音频。请确认视频有声音，或先转为 MP3 / M4A。','No readable audio. Try an MP3 or M4A instead.'):tr('无法解码这个文件。请先在「文件」中下载完整音频并确认能播放，或转为 MP3、M4A、WAV。','Try an MP3, M4A or WAV.');
      return;
    }
    if(!active())return;
    if(!storeOnly){
      stopPlayback();beatBuffer=originalBeat=audio;speed.value='1';keyShift.value='0';resetLoop();
    beatNameEl.textContent=name;beatNameEl.title=name;
    showWave();updateTrackButtons();
    statusEl.textContent=tr('伴奏已就绪','Backing ready');
    }
    try{
      const id=saved?.id||JSON.stringify([name,file.size,file.lastModified]);
      const data=saved?.audio||extracted||(fromVideo?encodeWav(audio):new Blob([file],{type:file.type}));
    const previous=saved||await catalog('readonly',s=>s.get(id));
    await catalog('readwrite',s=>s.put({...previous,id,name,audio:data,duration:audio.duration,used:Date.now()}));
      if(!storeOnly)recentSongs(recent,3);
      return 'saved';
    }catch{
      if(!storeOnly&&active())statusEl.textContent=tr('可试听，未能保存到本机伴奏库。请检查可用空间。','Ready for playback. Not saved locally. Check available storage.');
      return storeOnly?'failed':'loaded';
    }
  }
  async function importSelection(input){
    const files=Array.from(input.files||[]);
    if(!files.length||isRec)return;
    let saved=0,loaded=false;
    const session=epoch;
    for(const file of files){
      const job=importId+1;
      if(/^image\//i.test(file.type)||/\.(zip|rar|7z|pdf|docx?|jpe?g|png|heic)$/i.test(file.name)){
        if(files.length===1)statusEl.textContent=tr('请选择音频文件，压缩包请先解压。','Select audio. Unzip archives first.');
        continue;
      }
      const result=await loadBeat(file,/^video\//i.test(file.type)||/\.(mp4|mov|m4v|webm)$/i.test(file.name),null,loaded);
      if(job!==importId||session!==epoch||isRec)return;
      if(result==='saved')saved++;
      if(result==='saved'||result==='loaded')loaded=true;
    }
    if(files.length>1){
      recentSongs(recent,3);
      statusEl.textContent=tr('已保存 '+saved+' / '+files.length+' 首到本机伴奏库。','Saved '+saved+' / '+files.length+' locally.')+(saved<files.length?tr(' 部分未保存，请检查格式和存储空间。',' Check formats and free space.'):'');
    }
  }
  beatUpload.onchange=()=>importSelection(beatUpload);
  unfiltered.onchange=()=>importSelection(unfiltered);
  video.onchange=()=>loadBeat(video.files[0],true);

  let endTimer;
  const setVocalSyncMs = (ms, isAuto = false) => {
    const clamped = clampStudioSyncMs(ms);
    state.syncMs = clamped;
    state.autoSyncMs = isAuto ? clamped : state.autoSyncMs;
    if (!isAuto && ms === 0) state.autoSyncMs = 0;
    if (vocalSyncEl) vocalSyncEl.value = String(clamped);
    syncLabels();
  };
  const stopPlayback = () => {
    if (isPlaying) statusEl.textContent = '';
    clearTimeout(endTimer);
    cancelAnimationFrame(frame);
    isPlaying = false; labels();
    clearMediaSession();
    try { vocalSrc?.stop(); } catch {}
    try { beatSrc?.stop(); } catch {}
    try { activeChain?.stopLfo(); } catch {}
    try { playCtx?.close(); } catch {}
    playCtx = null;
    activeChain = null;
    playBtn.textContent = isZh() ? '▶ 回听' : '▶ Playback';
  };

  const updateTrackButtons = () => {
    const zh = isZh();
    labels();
    const blocked = studioBusy();
    recBtn.disabled = recordStarting || processingTake || importingVocal;
    playBtn.disabled = blocked || (!vocalBuffer && !beatBuffer);
    exportBtn.disabled = exporting || playBtn.disabled;
    for(const control of [vocalUpload,vocalImportBtn,beatUpload,clearBeatBtn,clearVocalBtn]) if (control) control.disabled = blocked;
    launcher.disabled = blocked;
    if (vocalBuffer) clearVocalBtn?.classList.remove('hidden');
    else {
      clearVocalBtn?.classList.add('hidden');
      if (vocalNameEl) vocalNameEl.textContent = zh ? '暂未录音' : 'No recording yet';
    }
    if (beatBuffer) clearBeatBtn?.classList.remove('hidden');
    else {
      clearBeatBtn?.classList.add('hidden');
      if (beatNameEl) beatNameEl.textContent = zh ? '可选导入伴奏' : 'Optional instrumental';
    }
  };

  clearVocalBtn?.addEventListener('click', () => {
    stopPlayback();
    customTake = false;
    vocalBuffer = null;recordingGain=1;
    setVocalSyncMs(0, false);
    vocalUpload.value = '';
    updateTrackButtons();
    statusEl.textContent = isZh()
      ? '已清空之前的人声，现在可以单独预览伴奏或重新录制。'
      : 'Previous vocal cleared. Ready to preview beat or record a fresh vocal take.';
  });

  clearBeatBtn?.addEventListener('click', () => {
    stopPlayback();
    importId++;beatBuffer=originalBeat=null;loopOn=false;beatSrc=null;beatNameEl.title='';
    beatUpload.value = '';
    updateTrackButtons();
    statusEl.textContent = isZh() ? '已清空伴奏轨。' : 'Backing track cleared.';
  });

  const startPlayback = async (onlyBeat=false, offset=0) => {
    if(studioBusy())return;
    const voice=onlyBeat?null:vocalBuffer;
    if(!onlyBeat||!beatBuffer||offset>=beatBuffer.duration-.01)offset=0;
    const zh = isZh();
    if (!voice && !beatBuffer) {
      statusEl.textContent = zh ? '请先录制/上传人声，或导入一首伴奏。' : 'Record/upload a vocal or import a beat first.';
      return;
    }
    stopPlayback();
    ensureAudioSession('playback');
    playCtx = new (window.AudioContext || window.webkitAudioContext)();
    const context = playCtx;
    if(!await resumePlaybackContext(context)){if(context===playCtx){stopPlayback();statusEl.textContent=tr('音频未启动，请重试或暂用 Safari。','Audio did not start. Retry or use Safari.')}return}
    if (context !== playCtx) return;

    const output=studioMixOutput(playCtx);
    if (voice) {
      activeChain = buildVocalChain(playCtx, state);
      vocalSrc = playCtx.createBufferSource();
      vocalSrc.buffer = vocalBuffer;
      vocalGainNode = playCtx.createGain();
      vocalGainNode.gain.value = state.vocalVol*recordingGain;
      vocalSrc.connect(activeChain.input);
      activeChain.output.connect(vocalGainNode).connect(output);
    }

    if (beatBuffer) {
      beatSrc = playCtx.createBufferSource();
      beatSrc.buffer = beatBuffer;
      beatGainNode = playCtx.createGain();
      beatGainNode.gain.value = state.beatVol;
      beatSrc.connect(beatGainNode).connect(output);
    }

    const start = playCtx.currentTime + 0.025;
    if (voice) {
      const plan = computeVocalSyncPlan(state.syncMs, voice.duration, Boolean(beatBuffer), offset);
      if (plan.vocalOffsetSec < voice.duration - 0.005) {
        vocalSrc.start(start + plan.vocalDelaySec, plan.vocalOffsetSec);
      }
    }
    if(beatBuffer){
      if(onlyBeat&&loopOn&&loopB>loopA){beatSrc.loop=true;beatSrc.loopStart=loopA;beatSrc.loopEnd=loopB;if(offset<loopA||offset>=loopB)offset=loopA}
      beatSrc.start(start,offset);follow(context,start,offset)
    }
    const duration=Math.max(0.05, mixDuration(voice,beatBuffer,state)-offset);
    if(!onlyBeat||!loopOn)endTimer=setTimeout(()=>{stopPlayback();if(beatBuffer)progress(0)},1000*(duration+.05));
    isPlaying = true; labels();
    setMediaSession(
      {
        title: beatNameEl?.textContent || vocalNameEl?.textContent || 'VocoFix Mix',
        artist: zh ? 'VocoFix 人声工作室' : 'VocoFix Vocal Studio',
        state: 'playing',
      },
      {
        play: () => { if (!isPlaying) startPlayback(onlyBeat, offset); },
        pause: () => stopPlayback(),
        stop: () => stopPlayback(),
      }
    );
    playBtn.textContent = zh ? '⏹ 停止预览' : '⏹ Stop Preview';
    statusEl.textContent = voice && beatBuffer
      ? (zh ? '正在预览人声 + 伴奏混音，可实时调节旋钮或点击“清空”重录人声。' : 'Playing vocal + beat mix — tweak knobs or click "Clear" on Track 1 to re-record.')
      : voice
        ? (zh ? '正在预览人声，可实时切换 5 套预设或对比干湿声！' : 'Playing vocal preview — switch presets or toggle FX ON / RAW DRY live!')
        : (zh ? '正在单独预览伴奏，点击“录制人声”即可跟着伴奏唱。' : 'Previewing backing track only — click Record Vocal to sing over it.');
  };

  playBtn.addEventListener('click', () => {
    if (isPlaying) stopPlayback();
    else startPlayback();
  });

  // 录制干声（如果导入了伴奏，会自动同步播放伴奏让你跟着唱！）
  const mixHint=document.getElementById('vfMixHint');
  let studioTimer=null, studioStartedAt=0;
  function stopStudioTimer(){
    if(studioTimer!==null)clearInterval(studioTimer);
    studioTimer=null;
  }
  function startStudioTimer(startedAt){
    stopStudioTimer();studioStartedAt=startedAt;
    const draw=()=>{
      if(!isRec)return;
      recBtn.textContent=tr('■ 停止录制 · ','■ Stop recording · ')+formatStudioElapsed(performance.now()-studioStartedAt);
    };
    draw();studioTimer=setInterval(draw,200);
  }
  function finishTake(){
    if(isRec&&mediaRec?.state==='recording'){
      recBtn.disabled=true;
      stopStudioTimer();
      mediaRec.stop();
      try{recBeatSrc?.stop()}catch{}
    }
  }
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){finishTake();if(isPlaying)stopPlayback()}
  });
  let studioWakeHeld = false;
  function releaseMic() {
    stopStudioTimer();
    document.getElementById('vfMix').classList.remove('busy');mixHint.textContent='';
    if (studioWakeHeld) { studioWakeHeld = false; releaseWakeLock(); }
    try { recBeatSrc?.stop(); } catch {}
    recBeatCtx?.close().catch(()=>{});
    recBeatCtx = recBeatSrc = recBeatGain = null;cancelAnimationFrame(frame);if(beatBuffer)progress(0);
    recStream?.getTracks().forEach(track=>track.stop());
    recStream = null;
    ensureAudioSession('playback');
    isRec = false;
    recBtn.classList.remove('pulse-ring');
    recBtn.textContent = isZh() ? '录制人声' : 'Record Vocal';
    updateTrackButtons();
  }
  recBtn.addEventListener('click', async () => {
    const zh = isZh();
    if (isRec) {
      finishTake();
      return;
    }
    if (studioBusy()) return;
    const id=++epoch;
    stopPlayback();
    recordStarting=true;
    updateTrackButtons();
    statusEl.textContent=tr('正在请求麦克风权限…','Requesting microphone access…');
    let phase="input";try {
      // 即使没有伴奏，也先切换到边放边录的音频会话。
      ensureAudioSession('play-and-record');
      try { recBeatCtx=primeAudio(true); } catch { recBeatCtx=null; }
      const stream=await getMic(false);
      if(id!==epoch||document.hidden) { stream.getTracks().forEach(t=>t.stop());if(id===epoch)releaseMic();return; }
      recStream=stream;phase="encoder";
      const trackDiag = inspectInputTrack(stream, zh);
      let measuredRtlMs = 0;
      const chunks=[];
      // iOS 麦克风权限切换后优先保留手势中启动的音频上下文，避免关闭另一上下文干扰输出路由。
      phase='audio';ensureAudioSession('play-and-record');
      try {
        if(!recBeatCtx)throw Error('No initial context');
        await resumeMic(recBeatCtx);
      } catch {
        try{await recBeatCtx?.close()}catch{}
        recBeatCtx=null;
        try{recBeatCtx=primeAudio(true);await resumeMic(recBeatCtx)}
        catch{try{await recBeatCtx?.close()}catch{};recBeatCtx=null}
      }
      if(id!==epoch||document.hidden){stream.getTracks().forEach(t=>t.stop());if(id===epoch)releaseMic();return}
      if(beatBuffer&&!recBeatCtx)throw Object.assign(Error('Audio session unavailable'),{name:'Suspended'});
      if(beatBuffer) measuredRtlMs=estimateStudioSyncMs(recBeatCtx,stream.getAudioTracks?.()[0]);
      phase='encoder';
      let recorder=null,clockCapture=false;
      if(recBeatCtx && typeof recBeatCtx.createScriptProcessor==='function'){
        try{
          recorder=createStudioClockCapture(recBeatCtx,stream,beatBuffer,state.beatVol,at=>follow(recBeatCtx,at));
          // 处理器未回调时不等待到整段录音结束：立即选用独立原生干声录音器，伴奏照常启动。
          if(await recorder.waitReady())clockCapture=true;
          else{recorder.dispose();recorder=null}
        }catch{recorder?.dispose?.();recorder=null}
      }
      if(id!==epoch||document.hidden){recorder?.dispose?.();stream.getTracks().forEach(t=>t.stop());if(id===epoch)releaseMic();return}
      if(!recorder)recorder=makeRecorder(stream);
      mediaRec=recorder;
      if (clockCapture) {
        recBeatSrc=recorder.backingSrc;recBeatGain=recorder.backingGain;
        recorder.onlevel=peak=>{
          if(id!==epoch||!isRec)return;
          const db=Math.max(-60,Math.round(20*Math.log10(Math.max(.001,peak))));
          statusEl.textContent=beatBuffer?tr('跟唱录音 · 人声 '+db+' dB','Recording with backing · voice '+db+' dB'):tr('录音中 · 人声 '+db+' dB','Recording · voice '+db+' dB');
        };
      }
      recorder.onerror=()=>{if(id===epoch){++epoch;recordStarting=false;processingTake=false;releaseMic();statusEl.textContent=tr('录音中断，请重试。','Recording interrupted. Retry.')}};
      recorder.ondataavailable=e=>{if(e.data.size) chunks.push(e.data);};
      recorder.onstop=async()=>{
        if(id!==epoch) return;
        processingTake=true;releaseMic();
        recBtn.disabled=true;
        statusEl.textContent=tr('正在处理录音…','Preparing take…');
        try {
          const decoded=clockCapture ? recorder.recordedBuffer : await decode(new Blob(chunks,{type:recorder.mimeType}));
          if (!decoded || decoded.duration < 0.05) throw Error('empty take');
          if(id!==epoch) return;
          customTake=true;
          vocalBuffer=decoded;recordingGain=studioVocalBoost(decoded);
          setVocalSyncMs(measuredRtlMs, measuredRtlMs !== 0);
          vocalNameEl.textContent=(zh?'麦克风录音 · ':'Mic · ')+decoded.duration.toFixed(1)+'s';
          const syncNote = measuredRtlMs < 0
            ? (zh ? `（已自动补偿跟唱延迟 ${measuredRtlMs} ms，可微调滑块）` : ` (Auto latency offset ${measuredRtlMs} ms applied)`)
            : '';
          let peak=0;
          const recorded=decoded.getChannelData(0);
          for(let i=0;i<recorded.length;i+=4)peak=Math.max(peak,Math.abs(recorded[i]));
          statusEl.textContent=peak<0.001
            ? tr('录音音量很低，请检查麦克风权限和麦距，再试听或重录。','Recording is very quiet. Check microphone permission and distance.')
            : (zh?'录制完成，点击回听。':'Ready to preview.') + syncNote;
          updateTrackButtons();
        } catch {
          if(id===epoch) statusEl.textContent=zh?'录音无法读取，请再录一段。':'Recording could not be read. Try again.';
        } finally {processingTake=false;mixHint.textContent="";if(id===epoch)updateTrackButtons(); }
      };
      if(beatBuffer && !clockCapture) {
        phase='encoder';
        recBeatSrc=recBeatCtx.createBufferSource();
        recBeatSrc.buffer=beatBuffer;
        recBeatGain=recBeatCtx.createGain();
        recBeatGain.gain.value=state.beatVol;
        recBeatSrc.connect(recBeatGain).connect(recBeatCtx.destination);
      }
      recorder.start();
      const startedAt=performance.now();
      studioWakeHeld = true;
      holdWakeLock();
      if (!clockCapture&&recBeatSrc&&recBeatCtx) {const at=recBeatCtx.currentTime+.025;recBeatSrc.start(at);follow(recBeatCtx,at)}
      recordStarting=false;isRec=true;document.getElementById("vfMix").classList.add("busy");
      updateTrackButtons();
      startStudioTimer(startedAt);
      recBtn.classList.add('pulse-ring');
      const baseRecMsg = beatBuffer && !clockCapture ? tr('跟唱录音中 · 兼容模式','Recording with backing · compatibility mode') : (zh ? (beatBuffer ? '跟唱录音中…' : '人声录音中…') : 'Recording…');
      statusEl.textContent = trackDiag.warning ? `${baseRecMsg} ${trackDiag.warning}` : baseRecMsg;
    } catch(err) {
      if(id===epoch) {
        recordStarting=false;
        releaseMic();
        statusEl.textContent=micHint(err,zh,phase);
      }
    } finally { if(id===epoch){recordStarting=false;updateTrackButtons()} }
  });

  // 独立按钮直接打开文件选择器，不使用 audio/* 触发 iPhone 的媒体捕获入口。
  vocalImportBtn?.addEventListener('click',()=>{
    if(studioBusy())return;
    vocalUpload.value='';
    vocalUpload.click();
  });
  for(const input of [vocalUpload]) {
    input.addEventListener('change',async()=>{
      const file=input.files?.[0];
      if(!file || studioBusy()) return;
      input.value='';
      stopPlayback();
      const id=++epoch;
      importingVocal=true;updateTrackButtons();
      statusEl.textContent=isZh()?'正在读取音频…':'Loading audio…';
      try {
        const audio=await decode(file);
        if(id!==epoch) return;
        stopPlayback();
        vocalBuffer=audio;recordingGain=1; customTake=true;
        setVocalSyncMs(0, false);
        vocalNameEl.textContent=file.name+' · '+audio.duration.toFixed(1)+'s';
        updateTrackButtons();
        statusEl.textContent=isZh()?'音轨已就绪':'Track ready';
      } catch {
        if(id===epoch) statusEl.textContent=tr('文件未能读取，请从「文件」中选择已下载的 WAV、MP3 或 M4A。原人声保留。','Unable to read file. Choose a downloaded WAV, MP3 or M4A. Previous take kept.');
      } finally {
        if(id===epoch){importingVocal=false;updateTrackButtons()}
      }
    });
  }

  // 离线无损渲染导出 WAV
  exportBtn.addEventListener('click', async () => {
    const zh = isZh();
    if (!vocalBuffer && !beatBuffer) return;
    statusEl.textContent = zh ? '正在离线无损渲染棚录 WAV 成品…' : 'Rendering studio mix to WAV...';
    const baseBuf = vocalBuffer || beatBuffer;
    const sr = baseBuf.sampleRate;
    const duration = mixDuration(vocalBuffer,beatBuffer,state);
    const preset = state.bypass ? 'dry' : state.preset;
    exporting = true;
    exportBtn.disabled=true;
    try {
    const offline = new OfflineAudioContext(2, Math.ceil(duration * sr), sr);
    const output=studioMixOutput(offline);

    if (vocalBuffer) {
      const chain = buildVocalChain(offline, state);
      const vSrc = offline.createBufferSource();
      vSrc.buffer = vocalBuffer;
      const vGain = offline.createGain();
      vGain.gain.value = state.vocalVol*recordingGain;
      vSrc.connect(chain.input);
      chain.output.connect(vGain).connect(output);
      const plan = computeVocalSyncPlan(state.syncMs, vocalBuffer.duration, Boolean(beatBuffer), 0);
      if (plan.vocalOffsetSec < vocalBuffer.duration - 0.005) {
        vSrc.start(plan.vocalDelaySec, plan.vocalOffsetSec);
      }
    }

    if (beatBuffer) {
      const bSrc = offline.createBufferSource();
      bSrc.buffer = beatBuffer;
      const bGain = offline.createGain();
      bGain.gain.value = state.beatVol;
      bSrc.connect(bGain).connect(output);
      bSrc.start(0);
    }

    const rendered = await offline.startRendering();
    const wavBlob = encodeWav(rendered);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(wavBlob);
    a.download = `vocofix-${preset}-mix.wav`;
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),60000);
    statusEl.textContent = zh ? '棚录无损 WAV 成品已导出下载！' : 'Exported studio WAV mix!';
    } catch {
      statusEl.textContent=zh?'导出失败，请尝试较短的音频。':'Export failed. Try shorter tracks.';
    } finally { exporting=false; updateTrackButtons(); }
  });

  window.addEventListener('pagehide',()=>{
    epoch++;
    stopPlayback();
    if (isRec||recStream||recBeatCtx) {
      try { mediaRec.stop(); } catch {}
      releaseMic();
    }
    recBtn.disabled=false;
  });
  applyPreset('pop');
  updateTrackButtons();

  return {
    async loadExternalVocal(blob, label = '') {
      if (!blob || customTake || studioBusy()) return;
      try {
        const audio=await decode(blob);
        if(customTake || studioBusy()) return;
        vocalBuffer=audio;recordingGain=1;
        setVocalSyncMs(0, false);
        if (vocalNameEl) {
          vocalNameEl.textContent = label || (isZh() ? `最近一次分析 (${vocalBuffer.duration.toFixed(1)}秒)` : `Latest Analysis (${vocalBuffer.duration.toFixed(1)}s)`);
        }
        updateTrackButtons();
      } catch {}
    },
    isCaptureBusy(){return studioBusy()||exporting},
    resetPlayback(){if(studioBusy()||exporting)return false;stopPlayback();return true},
    protectCapture(){
      if(!processingTake&&!isRec&&!recordStarting&&!importingVocal)return false;
      mixHint.textContent=(processingTake||recordStarting||importingVocal)?tr('请等待当前录音或导入处理完成。','Please wait for capture or import to finish.'):tr('请先停止录制，保留本次人声后再切换。','Stop recording to keep this take before leaving.');
      recBtn.scrollIntoView({block:'center'});return true;
    },
    stopAll() {
      epoch++;
      importingVocal=false;recordStarting=false;processingTake=false;
      if(picker.open)picker.close();
      stopPlayback();
      if(isRec||recStream||recBeatCtx) {
        try { mediaRec.stop(); } catch {}
        releaseMic();
      }
      recBtn.disabled=false;
      statusEl.textContent='';
      updateTrackButtons();
    },
  };
}

// Overlap-add with linked stereo offsets. Sample inside each grain at the
// pitch ratio, but advance the next grain according to the requested tempo.
export async function transformBacking(input,tempo,semitones,active=()=>true){
  if(tempo===1&&!semitones)return input;
  const sr=input.sampleRate,channels=Math.min(2,input.numberOfChannels),length=Math.round(input.length/tempo);
  if(length*channels>32000000)throw Error('memory');
  const result=new AudioBuffer({length,numberOfChannels:channels,sampleRate:sr});
  const src=Array.from({length:channels},(_,c)=>input.getChannelData(c));
  const dst=src.map((_,c)=>result.getChannelData(c));
  const rate=2**(semitones/12),hop=Math.round(sr*.032),fade=Math.round(sr*.012),radius=Math.round(sr*.006);
  for(let pos=0;pos<length;pos+=hop){
    if(pos%(hop*48)===0){await new Promise(r=>setTimeout(r,0));if(!active())return null}
    let start=Math.round(pos*tempo),best=-Infinity;
    if(pos&&pos+fade<length&&start+radius+fade*rate<input.length){
      const center=start;
      for(let j=-radius;j<=radius;j+=2){
        let dot=0,power=1e-8;
        for(let i=0;i<fade;i+=10){
          const val=src[0][center+j+Math.round(i*rate)];
          dot+=val*dst[0][pos+i];power+=val*val;
        }
        const score=dot/Math.sqrt(power);
        if(score>best){best=score;start=center+j}
      }
    }
    for(let c=0;c<channels;c++){
      const a=src[c],b=dst[c];
      for(let i=0;i<hop+fade&&pos+i<length;i++){
        const x=start+rate*i,k=Math.floor(x),f=x-k;
        if(k+1>=a.length)break;
        const y=a[k]*(1-f)+a[k+1]*f;
        b[pos+i]=pos&&i<fade?b[pos+i]*(1-i/fade)+y*i/fade:y;
      }
    }
  }
  return result;
}
