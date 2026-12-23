// v162 跟琴录音：人声延迟对齐、混音防削波、停止后原位继续
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mixScaleTake, alignVocal, SCALE_VOCAL_ADVANCE_SEC, normalizeTakeAlignMs } from '../public/piano-keyboard.js';

const sr = 48000;
const len = sr * 2;

// 1. 延迟对齐：琴声脉冲在 0.500s，人声因硬件往返延迟 85ms 在 0.585s 出现；对齐后误差必须 < 5ms
{
  const pianoL = new Float32Array(len), pianoR = new Float32Array(len), vocal = new Float32Array(len);
  const pianoAt = Math.round(0.5 * sr), latency = 0.085;
  pianoL[pianoAt] = pianoR[pianoAt] = 0.5;
  vocal[pianoAt + Math.round(latency * sr)] = 0.5;
  const aligned = alignVocal(vocal, sr, latency);
  const vocalAt = aligned.findIndex((x) => x > 0.4);
  const errMs = Math.abs(vocalAt - pianoAt) / sr * 1000;
  assert.ok(errMs < 5, `vocal/piano alignment error ${errMs}ms must be < 5ms`);
  assert.equal(aligned.length, vocal.length, 'aligned vocal keeps full length');
  console.log(`1. Latency-compensated alignment error: ${errMs.toFixed(3)} ms`);
}

// v165：固定205ms提前，验证回听与保存同一偏移且不修改原声。
{
  assert.equal(SCALE_VOCAL_ADVANCE_SEC, 0.205);
  const voice = new Float32Array(len), piano = new Float32Array(len);
  const target = sr, recorded = target + Math.round(sr * SCALE_VOCAL_ADVANCE_SEC);
  voice[recorded] = 0.3; piano[target] = 0.3;
  const shifted = alignVocal(voice, sr, SCALE_VOCAL_ADVANCE_SEC);
  const mixed = mixScaleTake({ vocal: voice, pianoL: piano, pianoR: piano, sampleRate: sr,
    latencySec: SCALE_VOCAL_ADVANCE_SEC, pianoGain: 1, vocalGain: 1 });
  assert.ok(Math.abs(shifted[target] - 0.3) < 1e-6);
  assert.ok(Math.abs(mixed.left[target] - 0.6) < 1e-6);
  assert.equal(mixed.left.findIndex(x => x > 0.5), target);
  assert.ok(Math.abs(voice[recorded] - 0.3) < 1e-6);
}

// 2. 混音不削波：人声和琴声都接近满幅时，输出峰值压到 0.98；音量滑块按比例生效
{
  const pianoL = new Float32Array(len).fill(0.9), pianoR = new Float32Array(len).fill(0.9), vocal = new Float32Array(len).fill(0.9);
  const loud = mixScaleTake({ vocal, pianoL, pianoR, sampleRate: sr, latencySec: 0, vocalGain: 1.5, pianoGain: 1.5 });
  let peak = 0;
  for (let i = 0; i < loud.left.length; i++) peak = Math.max(peak, Math.abs(loud.left[i]), Math.abs(loud.right[i]));
  assert.ok(peak <= 0.98 + 1e-6, `mix peak ${peak} must be <= 0.98`);
  assert.equal(loud.left.length, len, 'mix length equals take length');

  const quiet = mixScaleTake({ vocal: new Float32Array(len).fill(0.1), pianoL: new Float32Array(len).fill(0.1), pianoR: new Float32Array(len), sampleRate: sr, vocalGain: 1, pianoGain: 0 });
  assert.ok(Math.abs(quiet.left[100] - 0.1) < 1e-6 && Math.abs(quiet.right[100] - 0.1) < 1e-6, 'piano volume 0 must leave voice only');
  console.log(`2. Mix peak guarded at ${peak.toFixed(3)}, gains applied correctly`);
}

// 3. 界面与行为：录音按钮/回听条存在；停止第一下停在当前位置，第二下才回开头
{
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const kb = readFileSync(new URL('../public/piano-keyboard.js', import.meta.url), 'utf8');
  for (const id of ['drillRecTakeBtn', 'scaleTakePanel', 'scaleTakePlayBtn', 'scaleTakeSeek', 'scaleTakeTime', 'scaleTakeVoiceVol', 'scaleTakePianoVol', 'scaleTakeExportBtn', 'scaleTakeSaveBtn', 'scaleTakeStatus']) {
    assert.ok(html.includes(`id="${id}"`), `index.html must include #${id}`);
  }
  assert.ok(kb.includes('if (isPlaying) stopDrill(false);\n    else stopDrill(true);'), 'Stop must keep position first, restart on second press');
  assert.ok(kb.includes("createMediaStreamSource(stream)") && kb.includes('instrumentTap(ctx)'), 'Take must record mic + internal piano tap');
  // v163：外放录音开启回声消除、录前重建音频引擎、回听走 Web Audio 而不是 <audio>
  assert.ok(kb.includes('echoCancellation: true, noiseSuppression: false, autoGainControl: false'), 'speaker recording must enable echo cancellation');
  assert.ok(kb.includes('if (oldCtx) oldCtx.close()'), 'audio engine must be rebuilt after mic opens');
  assert.ok(!html.includes('id="scaleTakeAudio"') && kb.includes('src.buffer = takeBuffer'), 'playback must use Web Audio buffer');
  assert.ok(kb.includes('latencySec: takeAlignMs / 1000, vocalGain'), 'playback uses the user voice sync');
  assert.ok(kb.includes('alignVocal(lastTake.vocal, lastTake.sampleRate, takeAlignMs / 1000)'), 'saved take uses the same voice sync');
  // 人声对齐按钮：默认 205 ms，每次 ±10 ms，范围 -300~800 ms，记在本机
  for (const id of ['scaleTakeAlign', 'scaleTakeAlignVal', 'scaleTakeAlignEarlier', 'scaleTakeAlignLater', 'scaleTakeAlignReset']) assert.ok(html.includes(`id="${id}"`), id);
  assert.equal(normalizeTakeAlignMs('abc'), 205);
  assert.equal(normalizeTakeAlignMs(2000), 800);
  assert.equal(normalizeTakeAlignMs(-999), -300);
  assert.equal(normalizeTakeAlignMs(213), 215);
  assert.ok(kb.includes('setTakeAlign(takeAlignMs + 10)') && kb.includes('setTakeAlign(takeAlignMs - 10)'));
  // v167：录完必须丢弃“边放边录”模式下的音频引擎，否则手机上键盘/回听声音会走听筒，像没声音
  const fin = kb.slice(kb.indexOf('const finalizeScaleRecording'), kb.indexOf('const renderTakeReview'));
  assert.ok(/if \(sharedAudioCtx === r\.ctx\) \{\s*sharedAudioCtx = null;\s*r\.ctx\.close\(\)/.test(fin), 'recording engine must be closed after a take');
  assert.ok(kb.includes('if (scaleRec !== r) return;\n        const ib'));
  assert.ok(kb.includes('if (!r.finalizing && r.frames >= r.maxFrames)'));
}
console.log('PASS: scale take recording (alignment < 5ms, no clipping, UI) and stop-resume behaviour');
