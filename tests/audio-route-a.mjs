// Route A Empirical Verification Suite (Google Web Audio Stack)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  muteSink,
  inspectInputTrack,
  holdWakeLock,
  releaseWakeLock,
  readOutputLatencySec,
  setMediaSession,
  clearMediaSession,
} from '../public/mic.js';
import { createPair } from '../public/take-pair.js';
import { scheduleMetronomeClicks, METRO_METERS, METRO_ORDER, nextMetroMeter, metroBeatStrength, metroBpmFromAngle, metroSignedAngleDelta, initMetronome } from '../public/suno-features.js';
import { stepScaleCursor } from '../public/piano-keyboard.js';
import { computeVocalSyncPlan, encodeWav, mixDuration } from '../public/voloco-studio.js';

// 1. 实证 1：take-pair 必须默认旁路 WebRTC 3A (AGC/NS/AEC === false) 并联动 WakeLock
{
  const controls = {};
  const get = (id) => (controls[id] ??= {});
  globalThis.document = { getElementById: get, addEventListener() {} };
  globalThis.window = globalThis;
  window.addEventListener = () => {};

  let capturedConstraints = null;
  let wakeActive = 0;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        async getUserMedia(opts) {
          capturedConstraints = opts;
          return {
            getAudioTracks: () => [{ label: 'Built-in Microphone', getSettings: () => ({ sampleRate: 48000, autoGainControl: false, noiseSuppression: false, echoCancellation: false }) }],
            getTracks: () => [{ stop() {} }],
          };
        },
      },
      wakeLock: {
        async request(type) {
          assert.equal(type, 'screen');
          wakeActive++;
          return {
            released: false,
            addEventListener() {},
            async release() {
              this.released = true;
              wakeActive--;
            },
          };
        },
      },
      mediaSession: {
        playbackState: 'none',
        metadata: null,
        handlers: {},
        setActionHandler(k, fn) {
          this.handlers[k] = fn;
        },
      },
    },
  });
  globalThis.MediaMetadata = class {
    constructor(init) { Object.assign(this, init); }
  };
  globalThis.MediaRecorder = class {
    start() { this.state = 'recording'; }
    stop() {
      this.state = 'inactive';
      queueMicrotask(() => {
        this.ondataavailable({ data: new Blob(['vocal']) });
        this.onstop();
      });
    }
  };

  const pair = createPair({ querySelector: (id) => get(id.slice(1)) }, () => {});
  pair.open('test_3a', true);
  await get('take0').onclick();
  assert.deepEqual(capturedConstraints, {
    audio: { autoGainControl: false, noiseSuppression: false, echoCancellation: false },
    video: false,
  }, 'take-pair must disable WebRTC 3A');
  assert.equal(wakeActive, 1, 'WakeLock must be acquired during recording');
  await new Promise((r) => setTimeout(r, 520));
  await get('take0').onclick();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(wakeActive, 0, 'WakeLock must be released on recording stop');
}

// 2. 实证 2：静音 Sink (setSinkId({type:'none'})) 与蓝牙窄带 HFP/SCO 100% 检出
{
  let sinkArg = null;
  const mockCtx = { async setSinkId(arg) { sinkArg = arg; } };
  assert.equal(await muteSink(mockCtx), true);
  assert.deepEqual(sinkArg, { type: 'none' });

  const hfp8k = inspectInputTrack({
    getAudioTracks: () => [{ label: 'AirPods Pro Hands-Free AG Audio', getSettings: () => ({ sampleRate: 8000 }) }],
  }, true);
  assert.equal(hfp8k.narrowband, true);
  assert.equal(hfp8k.bluetoothHfp, true);
  assert.match(hfp8k.warning, /8000 Hz/);

  const sco16k = inspectInputTrack({
    getAudioTracks: () => [{ label: 'Bluetooth Headset', getSettings: () => ({ sampleRate: 16000 }) }],
  }, false);
  assert.equal(sco16k.narrowband, true);
  assert.match(sco16k.warning, /16000 Hz/);

  const clean48k = inspectInputTrack({
    getAudioTracks: () => [{ label: 'MacBook Pro Microphone', getSettings: () => ({ sampleRate: 48000, autoGainControl: false, noiseSuppression: false, echoCancellation: false }) }],
  }, true);
  assert.equal(clean48k.narrowband, false);
  assert.equal(clean48k.bluetoothHfp, false);
  assert.equal(clean48k.warning, '');
}

// 3. 实证 3：Web Audio 双时钟前瞻排程（模拟主线程定时器 ±19ms 抖动下，128 拍排程误差 < 0.0001ms）
{
  const startedTimes = [];
  const fakeCtx = {
    currentTime: 0,
    destination: {},
    createOscillator() {
      return {
        frequency: { setValueAtTime() {} },
        connect() {},
        start(t) { startedTimes.push(t); },
        stop() {},
      };
    },
    createGain() {
      return {
        gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect() {},
      };
    },
  };
  const bpm = 120;
  const expectedPeriod = 60 / bpm; // 0.500s
  const clockState = { beat: 0, nextNoteTime: 0.020 };
  let seed = 42;
  const jitter = () => (((seed = (seed * 48271) % 2147483647) / 2147483647) - 0.5) * 0.038; // ±19ms JS timer jitter

  while (startedTimes.length < 128) {
    scheduleMetronomeClicks(fakeCtx, clockState, bpm, 0.12, 1);
    fakeCtx.currentTime += Math.max(0.004, 0.025 + jitter());
  }

  let maxErrMs = 0;
  for (let i = 1; i < startedTimes.length; i++) {
    const dt = startedTimes[i] - startedTimes[i - 1];
    maxErrMs = Math.max(maxErrMs, Math.abs(dt - expectedPeriod) * 1000);
  }
  assert.ok(maxErrMs < 0.0001, `Metronome lookahead jitter must be < 0.0001ms, got ${maxErrMs}ms`);

  // 验证练声曲步进器零漂移
  const scaleCursor = { rootMidi: 60, phase: 'notes', stepIdx: 0, nextTime: 1.0 };
  const pattern = [0, 2, 4, 5, 7, 5, 4, 2, 0];
  const noteTimes = [];
  for (let i = 0; i < pattern.length; i++) {
    const evt = stepScaleCursor(scaleCursor, pattern, 60, 67, 96, true, 0.5);
    assert.equal(evt.kind, 'note');
    noteTimes.push(evt.time);
  }
  for (let i = 1; i < noteTimes.length; i++) {
    const errMs = Math.abs((noteTimes[i] - noteTimes[i - 1]) - (60 / 96)) * 1000;
    assert.ok(errMs < 0.0001, `Scale note interval drift must be < 0.0001ms, got ${errMs}ms`);
  }
}

// 4. 实证 4：伴奏跟唱 RTL 往返延迟自动检测 + 导出 WAV 回环脉冲对齐误差 < 1ms (实测 === 0.000ms)
{
  const sr = 48000;
  // 模拟 Chrome AudioContext 上报 baseLatency=5.3ms, outputLatency=67.7ms (+12ms 输入缓冲 = 85ms)
  const rtlSec = readOutputLatencySec({ baseLatency: 0.0053, outputLatency: 0.0677 });
  const autoSyncMs = -Math.round((rtlSec * 1000) / 5) * 5;
  assert.equal(autoSyncMs, -85);

  const durSec = 1.5;
  const totalSamples = Math.floor(durSec * sr);
  const beatClickIdx = Math.floor(0.500 * sr); // 伴奏拍点在 500.0ms (sample 24000)
  const rawVocalClickIdx = Math.floor((0.500 + 0.085) * sr); // 跟唱录音受 85ms RTL 影响落在 585.0ms (sample 28080)

  const beatPcm = new Float32Array(totalSamples);
  const rawVocalPcm = new Float32Array(totalSamples);
  beatPcm[beatClickIdx] = 0.9;
  rawVocalPcm[rawVocalClickIdx] = 0.9;

  const plan = computeVocalSyncPlan(autoSyncMs, durSec, true, 0);
  assert.equal(plan.vocalDelaySec, 0);
  assert.equal(plan.vocalOffsetSec, 0.085);

  // 按 OfflineAudioContext vSrc.start(plan.vocalDelaySec, plan.vocalOffsetSec) 的采样对齐规则渲染左右声道对比
  const trimSamples = Math.round(plan.vocalOffsetSec * sr);
  const delaySamples = Math.round(plan.vocalDelaySec * sr);
  const alignedVocal = new Float32Array(totalSamples);
  for (let i = 0; i + trimSamples < rawVocalPcm.length && i + delaySamples < alignedVocal.length; i++) {
    alignedVocal[i + delaySamples] = rawVocalPcm[i + trimSamples];
  }

  const wavBlob = encodeWav({
    numberOfChannels: 2,
    sampleRate: sr,
    length: totalSamples,
    getChannelData: (ch) => (ch === 0 ? beatPcm : alignedVocal),
  });
  const wavView = new DataView(await wavBlob.arrayBuffer());
  let peakBeatSample = -1, peakVocalSample = -1, maxB = 0, maxV = 0;
  for (let i = 0; i < totalSamples; i++) {
    const bVal = Math.abs(wavView.getInt16(44 + i * 4, true));
    const vVal = Math.abs(wavView.getInt16(44 + i * 4 + 2, true));
    if (bVal > maxB) { maxB = bVal; peakBeatSample = i; }
    if (vVal > maxV) { maxV = vVal; peakVocalSample = i; }
  }
  const alignmentErrorMs = (Math.abs(peakVocalSample - peakBeatSample) / sr) * 1000;
  assert.equal(alignmentErrorMs, 0, `Loopback click alignment error must be < 15ms (expected 0ms), got ${alignmentErrorMs}ms`);
  assert.equal(mixDuration({ duration: 4 }, { duration: 3 }, { bypass: true, syncMs: -100 }), 3.9);
}

// 5. 实证 5：MediaSession 锁屏耳机状态绑定与 PWA 恒定 start_url 校验
{
  let paused = false;
  setMediaSession({ title: '五度练习 · C3', state: 'playing' }, { pause: () => { paused = true; } });
  assert.equal(navigator.mediaSession.playbackState, 'playing');
  assert.equal(navigator.mediaSession.metadata.title, '五度练习 · C3');
  navigator.mediaSession.handlers.pause();
  assert.equal(paused, true);
  clearMediaSession();
  assert.equal(navigator.mediaSession.playbackState, 'none');
  assert.equal(navigator.mediaSession.handlers.pause, null);

  await holdWakeLock();
  await releaseWakeLock(true);

  const manifest = JSON.parse(readFileSync(new URL('../public/manifest.json', import.meta.url), 'utf8'));
  assert.equal(manifest.start_url, './', 'PWA start_url must remain stable across releases for TWA compatibility');
}

console.log('PASS: Route A (3A bypass, silent sink, Bluetooth narrowband guard, <0.0001ms two-clock lookahead, 0.000ms RTL loopback sync, MediaSession & WakeLock)');

// v177：零漂移时钟不变，真实调度音符的首拍/分组重音与各拍号一致。
{
  assert.deepEqual(Object.keys(METRO_METERS),['2/2','2/4','3/4','4/4','5/4','3/8','6/8','7/8','9/8','12/8']);
  assert.equal(metroBpmFromAngle(225),40);
  assert.equal(metroBpmFromAngle(0),125);
  assert.equal(metroBpmFromAngle(135),210);
  assert.equal(metroBpmFromAngle(150),210);
  assert.equal(metroBpmFromAngle(215),40);
  assert.equal(metroSignedAngleDelta(350,10),20);
  assert.equal(metroSignedAngleDelta(10,350),-20);
  const patterns={'2/2':[2,0],'2/4':[2,0],'3/4':[2,0,0],'4/4':[2,0,0,0],'5/4':[2,0,0,1,0],'3/8':[2,0,0],'6/8':[2,0,0,1,0,0],'7/8':[2,0,1,0,1,0,0],'9/8':[2,0,0,1,0,0,1,0,0],'12/8':[2,0,0,1,0,0,1,0,0,1,0,0]};
  for(const [meter,pattern] of Object.entries(patterns)){
    const frequencies=[],times=[];
    const ctx={currentTime:0,destination:{},createOscillator(){return {frequency:{setValueAtTime(f){frequencies.push(f)}},connect(){},start(t){times.push(t)},stop(){}}},createGain(){return {gain:{setValueAtTime(){},exponentialRampToValueAtTime(){}},connect(){}}}};
    const state={beat:0,nextNoteTime:.02};
    while(times.length<pattern.length*2)scheduleMetronomeClicks(ctx,state,120,.51,1,null,meter),ctx.currentTime+=.5;
    const seq=[...pattern,...pattern];
    assert.deepEqual(frequencies.slice(0,seq.length),seq.map(a=>a===2?1120:a===1?940:780),meter);
    assert.deepEqual(seq.map((_,i)=>metroBeatStrength(meter,i)),seq);
    assert.ok(times.every((t,i)=>Math.abs(t-(.02+i*.5))<.000001));
  }
  console.log('Circular BPM mapping, 10 meters and real scheduler accent patterns passed');
}

// v179：节拍器改用与键盘音色同款的单按钮循环切拍号，10 拍号依次轮换并更新标签/拍点/持久化。
{
  assert.deepEqual(METRO_ORDER, ['2/2','2/4','3/4','4/4','5/4','3/8','6/8','7/8','9/8','12/8']);
  let cur = '4/4';
  const visited = [];
  for (let i = 0; i < METRO_ORDER.length; i++) {
    cur = nextMetroMeter(cur);
    visited.push(cur);
  }
  assert.equal(cur, '4/4');
  assert.equal(new Set(visited).size, METRO_ORDER.length);
  assert.equal(nextMetroMeter('unknown'), '2/2');

  const store = new Map();
  globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
  const mkNode = (init = {}) => {
    const attrs = {}, listeners = {};
    return {
      textContent: '', value: '90', title: '', children: [],
      style: { setProperty() {} },
      classList: { add() {}, remove() {}, toggle() {} },
      setAttribute(k, v) { attrs[k] = String(v); },
      getAttribute(k) { return attrs[k]; },
      addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
      click() { (listeners.click || []).forEach(fn => fn()); },
      replaceChildren(...nodes) { this.children = nodes; },
      ...init,
    };
  };
  const nodes = {
    metroToggleBtn: mkNode(), metroBpmRange: mkNode({ value: '90' }), metroBpmLabel: mkNode(),
    metroDial: mkNode(), metroMeterBtn: mkNode(), metroMeterLabel: mkNode(),
    metroUnitLabel: mkNode(), metroGrouping: mkNode(), metroBeatDots: mkNode(),
    metroBeatCounter: mkNode(), metroSlower: mkNode(), metroFaster: mkNode(),
  };
  globalThis.document = {
    documentElement: { lang: 'zh-CN' },
    getElementById: id => nodes[id] || null,
    createElement: () => mkNode(),
    addEventListener() {},
  };
  const ctrl = initMetronome();
  assert.equal(nodes.metroMeterLabel.textContent, '4/4');
  assert.equal(nodes.metroBeatDots.children.length, 4);
  assert.match(nodes.metroMeterBtn.getAttribute('aria-label'), /4\/4/);
  nodes.metroMeterBtn.click();
  assert.equal(nodes.metroMeterLabel.textContent, '5/4');
  assert.equal(nodes.metroBeatDots.children.length, 5);
  assert.equal(store.get('vc_metro_meter'), '5/4');
  nodes.metroMeterBtn.click();
  assert.equal(nodes.metroMeterLabel.textContent, '3/8');
  assert.equal(nodes.metroUnitLabel.textContent, '♪');
  ctrl.stop();
  console.log('Single-button cyclic meter switch verified');
}
