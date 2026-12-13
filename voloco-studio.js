// VocalCheck — Vocal FX Studio（完整中英双语支持）
import { isZh } from './i18n.js?v=108';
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

// 将 AudioBuffer 编码为标准 16-bit PCM WAV Blob
export function mixDuration(vocal, beat, settings) {
  const tail = settings.bypass ? 0 : settings.reverb ? 2.25 : 0.1;
  return Math.max(vocal ? vocal.duration + tail : 0, beat?.duration || 0);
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

export function initVolocoStudio() {
  const recBtn = document.getElementById('fxRecordBtn');
  const vocalUpload = document.getElementById('fxVocalUpload');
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
  };

  let vocalBuffer = null;
  let beatBuffer = null;
  let isRec = false, epoch = 0, customTake = false, exporting = false;
  async function decode(blob) {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    try { return await ctx.decodeAudioData(await blob.arrayBuffer()); }
    finally { await ctx.close(); }
  }
  let recStream = null;
  let mediaRec = null;
  let recBeatCtx = null;
  let recBeatSrc = null;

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
    abBtn.setAttribute('aria-pressed',String(!state.bypass));
    if (activeChain) activeChain.update(state);
    if (vocalGainNode) vocalGainNode.gain.value = state.vocalVol;
    if (beatGainNode) beatGainNode.gain.value = state.beatVol;
  };

  const updateSimpleFxUI = (activeMode = null) => {
    const emptyWrap = document.getElementById('fxSimpleEmptyWrap');
    const activeWrap = document.getElementById('fxSimpleActiveWrap');
    const hasAudio = Boolean(vocalBuffer || beatBuffer);
    emptyWrap?.classList.toggle('hidden', hasAudio);
    activeWrap?.classList.toggle('hidden', !hasAudio);

    document.querySelectorAll('.fx-simple-btn').forEach((btn) => {
      const m = btn.getAttribute('data-simple-fx');
      const on = activeMode !== null && m === activeMode;
      btn.classList.toggle('sub-pill-active', on);
    });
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

    if (abBtn) {
      abBtn.textContent = isZh() ? '棚录特效已开启' : 'FX ON (Studio)';
      abBtn.className = 'px-3.5 py-1.5 rounded-lg bg-emerald-500/20 text-emerald-300 border border-emerald-500/35 text-xs font-bold transition cursor-pointer';
    }

    document.querySelectorAll('.fx-preset-btn').forEach((b) => {
      const active = b.getAttribute('data-preset') === key;
      b.setAttribute('aria-pressed',String(active));
      b.className = active
        ? 'fx-preset-btn px-3.5 py-2 rounded-xl border border-transparent text-xs font-bold suno-cta transition shadow cursor-pointer'
        : 'fx-preset-btn px-3.5 py-2 rounded-xl border border-white/[0.1] bg-white/[0.04] hover:bg-white/[0.09] text-zinc-200 text-xs font-semibold transition cursor-pointer';
    });
    syncLabels();
    if (!isRec && autoPlay && (vocalBuffer || beatBuffer) && !isPlaying) startPlayback();
  };

  document.querySelectorAll('.fx-preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => applyPreset(btn.getAttribute('data-preset'), true));
  });

  // 1:1 参考站极简 4 按钮：原声 / 回声 / 温暖 / 停止（带清晰薄荷绿激活态高亮）
  document.querySelectorAll('.fx-simple-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.getAttribute('data-simple-fx');
      if (mode === 'stop') {
        stopPlayback();
        updateSimpleFxUI(null);
        return;
      }
      if (mode === 'dry') {
        state.bypass = true;
        if (abBtn) {
          abBtn.textContent = isZh() ? '原始干声 (关闭特效)' : 'RAW DRY (Bypass)';
          abBtn.className = 'px-3.5 py-1.5 rounded-lg bg-zinc-800 text-zinc-300 border border-zinc-600 text-xs font-bold transition cursor-pointer';
        }
        syncLabels();
        updateSimpleFxUI('dry');
        if (vocalBuffer || beatBuffer) startPlayback();
      } else if (mode === 'echo') {
        applyPreset('hall', false);
        updateSimpleFxUI('echo');
        if (vocalBuffer || beatBuffer) startPlayback();
      } else if (mode === 'warm') {
        applyPreset('lofi', false);
        updateSimpleFxUI('warm');
        if (vocalBuffer || beatBuffer) startPlayback();
      }
    });
  });

  reverbEl.addEventListener('input', () => { state.reverb = Number(reverbEl.value); syncLabels(); });
  compEl.addEventListener('input', () => { state.comp = Number(compEl.value); syncLabels(); });
  airEl.addEventListener('input', () => { state.air = Number(airEl.value); syncLabels(); });
  dblEl.addEventListener('input', () => { state.dbl = Number(dblEl.value); syncLabels(); });
  vocalVolEl.addEventListener('input', () => { state.vocalVol = Number(vocalVolEl.value) / 100; syncLabels(); });
  beatVolEl.addEventListener('input', () => { state.beatVol = Number(beatVolEl.value) / 100; syncLabels(); });

  abBtn.addEventListener('click', () => {
    const zh = isZh();
    state.bypass = !state.bypass;
    abBtn.textContent = zh
      ? (state.bypass ? '原始干声 (关闭特效)' : '棚录特效已开启')
      : (state.bypass ? 'RAW DRY (Bypass)' : 'FX ON (Studio)');
    abBtn.className = state.bypass
      ? 'px-4 py-2.5 rounded-xl bg-zinc-800 text-zinc-300 border border-zinc-600 text-xs font-bold transition'
      : 'px-4 py-2.5 rounded-xl bg-emerald-500/20 text-emerald-300 border border-emerald-500/35 text-xs font-bold transition';
    syncLabels();
  });

  let endTimer;
  const stopPlayback = () => {
    if (isPlaying) statusEl.textContent = '';
    clearTimeout(endTimer);
    isPlaying = false;
    try { vocalSrc?.stop(); } catch {}
    try { beatSrc?.stop(); } catch {}
    try { activeChain?.stopLfo(); } catch {}
    try { playCtx?.close(); } catch {}
    playCtx = null;
    activeChain = null;
    playBtn.textContent = isZh() ? '▶ 预览混音' : '▶ Preview Mix';
  };

  const updateTrackButtons = () => {
    const zh = isZh();
    playBtn.disabled = isRec || (!vocalBuffer && !beatBuffer);
    exportBtn.disabled = exporting || playBtn.disabled;
    for(const control of [vocalUpload,beatUpload,clearBeatBtn,clearVocalBtn]) control.disabled = isRec;
    updateSimpleFxUI(isPlaying ? (state.bypass ? 'dry' : state.preset === 'hall' ? 'echo' : state.preset === 'lofi' ? 'warm' : null) : null);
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
    vocalBuffer = null;
    vocalUpload.value = '';
    updateTrackButtons();
    statusEl.textContent = isZh()
      ? '已清空之前的人声，现在可以单独预览伴奏或重新录制。'
      : 'Previous vocal cleared. Ready to preview beat or record a fresh vocal take.';
  });

  clearBeatBtn?.addEventListener('click', () => {
    stopPlayback();
    beatBuffer = null;
    beatUpload.value = '';
    updateTrackButtons();
    statusEl.textContent = isZh() ? '已清空伴奏轨。' : 'Backing track cleared.';
  });

  const startPlayback = async () => {
    const zh = isZh();
    if (!vocalBuffer && !beatBuffer) {
      statusEl.textContent = zh ? '请先录制/上传人声，或导入一首伴奏。' : 'Record/upload a vocal or import a beat first.';
      return;
    }
    stopPlayback();
    playCtx = new (window.AudioContext || window.webkitAudioContext)();
    const context = playCtx;
    if (context.state === 'suspended') await context.resume();
    if (context !== playCtx) return;

    if (vocalBuffer) {
      activeChain = buildVocalChain(playCtx, state);
      vocalSrc = playCtx.createBufferSource();
      vocalSrc.buffer = vocalBuffer;
      vocalGainNode = playCtx.createGain();
      vocalGainNode.gain.value = state.vocalVol;
      vocalSrc.connect(activeChain.input);
      activeChain.output.connect(vocalGainNode).connect(playCtx.destination);
    }

    if (beatBuffer) {
      beatSrc = playCtx.createBufferSource();
      beatSrc.buffer = beatBuffer;
      beatGainNode = playCtx.createGain();
      beatGainNode.gain.value = state.beatVol;
      beatSrc.connect(beatGainNode).connect(playCtx.destination);
    }

    const start = playCtx.currentTime + 0.025;
    if (vocalBuffer) vocalSrc.start(start);
    if (beatBuffer) beatSrc.start(start);
    const duration = mixDuration(vocalBuffer,beatBuffer,state);
    endTimer = setTimeout(()=>{ stopPlayback(); updateSimpleFxUI(null); },1000*(duration+0.05));
    isPlaying = true;
    playBtn.textContent = zh ? '⏹ 停止预览' : '⏹ Stop Preview';
    statusEl.textContent = vocalBuffer && beatBuffer
      ? (zh ? '正在预览人声 + 伴奏混音，可实时调节旋钮或点击“清空”重录人声。' : 'Playing vocal + beat mix — tweak knobs or click "Clear" on Track 1 to re-record.')
      : vocalBuffer
        ? (zh ? '正在预览人声，可实时切换 5 套预设或对比干湿声！' : 'Playing vocal preview — switch presets or toggle FX ON / RAW DRY live!')
        : (zh ? '正在单独预览伴奏，点击“录制人声”即可跟着伴奏唱。' : 'Previewing backing track only — click Record Vocal to sing over it.');
  };

  playBtn.addEventListener('click', () => {
    if (isPlaying) stopPlayback();
    else startPlayback();
  });

  // 录制干声（如果导入了伴奏，会自动同步播放伴奏让你跟着唱！）
  function releaseMic() {
    try { recBeatSrc?.stop(); } catch {}
    recBeatCtx?.close().catch(()=>{});
    recBeatCtx = recBeatSrc = null;
    recStream?.getTracks().forEach(track=>track.stop());
    recStream = null;
    isRec = false;
    recBtn.classList.remove('pulse-ring');
    recBtn.textContent = isZh() ? '录制人声' : 'Record Vocal';
    updateTrackButtons();
  }
  recBtn.addEventListener('click', async () => {
    const zh = isZh();
    if (isRec) {
      recBtn.disabled=true;
      if(mediaRec.state !== 'inactive') mediaRec.stop();
      return;
    }
    const id=++epoch;
    stopPlayback();
    recBtn.disabled=true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false}
      });
      if(id!==epoch) { stream.getTracks().forEach(t=>t.stop()); return; }
      recStream=stream;
      const chunks=[];
      const recorder=mediaRec=new MediaRecorder(stream);
      recorder.ondataavailable=e=>{if(e.data.size) chunks.push(e.data);};
      recorder.onstop=async()=>{
        if(id!==epoch) return;
        releaseMic();
        recBtn.disabled=true;
        try {
          const decoded=await decode(new Blob(chunks,{type:recorder.mimeType}));
          if(id!==epoch) return;
          customTake=true;
          vocalBuffer=decoded;
          vocalNameEl.textContent=(zh?'麦克风录音 · ':'Mic · ')+decoded.duration.toFixed(1)+'s';
          statusEl.textContent=zh?'录制完成，点击预览混音试听。':'Ready to preview.';
          updateTrackButtons();
        } catch {
          if(id===epoch) statusEl.textContent=zh?'录音无法读取，请再录一段。':'Recording could not be read. Try again.';
        } finally { if(id===epoch) recBtn.disabled=false; }
      };
      if(beatBuffer) {
        recBeatCtx=new (window.AudioContext || window.webkitAudioContext)();
        recBeatSrc=recBeatCtx.createBufferSource();
        recBeatSrc.buffer=beatBuffer;
        const gain=recBeatCtx.createGain();
        gain.gain.value=state.beatVol;
        recBeatSrc.connect(gain).connect(recBeatCtx.destination);
      }
      recorder.start();
      recBeatSrc?.start();
      isRec=true;
      updateTrackButtons();
      recBtn.textContent=zh?'■ 停止录制':'■ Stop recording';
      recBtn.classList.add('pulse-ring');
      statusEl.textContent=zh?(beatBuffer?'正在跟伴奏录音，请戴耳机。':'正在录制干声，唱完后点击停止录制。'):'Recording. Use headphones with backing tracks.';
    } catch {
      if(id===epoch) {
        releaseMic();
        statusEl.textContent=zh?'无法录音，请检查麦克风权限或上传人声。':'Check microphone permissions or upload a vocal.';
      }
    } finally { if(id===epoch) recBtn.disabled=false; }
  });

  for(const input of [vocalUpload,beatUpload]) {
    input.addEventListener('change',async()=>{
      const file=input.files?.[0];
      if(!file || isRec) return;
      input.value='';
      stopPlayback();
      const id=epoch;
      statusEl.textContent=isZh()?'正在读取音频…':'Loading audio…';
      try {
        const audio=await decode(file);
        if(id!==epoch) return;
        stopPlayback();
        const vocal=input===vocalUpload;
        if(vocal) { vocalBuffer=audio; customTake=true; }
        else beatBuffer=audio;
        (vocal?vocalNameEl:beatNameEl).textContent=file.name+' · '+audio.duration.toFixed(1)+'s';
        updateTrackButtons();
        statusEl.textContent=isZh()?'音轨已就绪。跟伴奏录音时请戴耳机。':'Ready. Use headphones when recording with a backing track.';
      } catch {
        if(id===epoch) statusEl.textContent=isZh()?'无法读取该文件，请尝试 WAV 或 MP3。':'Try a WAV or MP3 file.';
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

    if (vocalBuffer) {
      const chain = buildVocalChain(offline, state);
      const vSrc = offline.createBufferSource();
      vSrc.buffer = vocalBuffer;
      const vGain = offline.createGain();
      vGain.gain.value = state.vocalVol;
      vSrc.connect(chain.input);
      chain.output.connect(vGain).connect(offline.destination);
      vSrc.start(0);
    }

    if (beatBuffer) {
      const bSrc = offline.createBufferSource();
      bSrc.buffer = beatBuffer;
      const bGain = offline.createGain();
      bGain.gain.value = state.beatVol;
      bSrc.connect(bGain).connect(offline.destination);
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
    if (isRec) {
      try { mediaRec.stop(); } catch {}
      releaseMic();
    }
    recBtn.disabled=false;
  });
  applyPreset('pop');
  updateSimpleFxUI(null);

  return {
    async loadExternalVocal(blob, label = '') {
      if (!blob || customTake || isRec) return;
      try {
        const audio=await decode(blob);
        if(customTake || isRec) return;
        vocalBuffer=audio;
        if (vocalNameEl) {
          vocalNameEl.textContent = label || (isZh() ? `最近一次分析 (${vocalBuffer.duration.toFixed(1)}秒)` : `Latest Analysis (${vocalBuffer.duration.toFixed(1)}s)`);
        }
        updateTrackButtons();
      } catch {}
    },
    stopAll() {
      epoch++;
      stopPlayback();
      if(isRec) {
        try { mediaRec.stop(); } catch {}
        releaseMic();
      }
      recBtn.disabled=false;
      statusEl.textContent='';
      updateTrackButtons();
    },
  };
}
