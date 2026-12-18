// VocoFix v143 — 音准与「本段音域」高精度回归实证测试（强胸声防翻八度 / 抗喷麦与毛刺音域过滤 / Viterbi 平滑 / 双语 C3-C4 统一记谱）
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { detectPitchYIN } from '../public/yin-pitch.js';
import { measureTake, scanRecording, buildLocalCoachReport, noteName } from '../public/coach-engine.js';
import { stdMidiToVocalLabel } from '../public/piano-keyboard.js';

const SR = 48000;

function synthSegs(segs) {
  const totalLen = Math.floor(segs.reduce((a, b) => a + b.dur, 0) * SR);
  const out = new Float32Array(totalLen);
  let cur = 0;
  let ph = 0;
  let humPh = 0;
  for (const seg of segs) {
    const n = Math.floor(seg.dur * SR);
    const amp = seg.amp ?? 0.38;
    for (let i = 0; i < n && cur + i < totalLen; i++) {
      const t = i / SR;
      let s = 0;
      if (seg.midi > 0) {
        const hz = 440 * 2 ** ((seg.midi - 69) / 12);
        ph += (2 * Math.PI * hz) / SR;
        const env = Math.min(1, t / 0.025) * Math.min(1, (seg.dur - t) / 0.035);
        if (seg.strongH2) {
          // 强胸声真声：H2 是 H1 的 2.0–2.4 倍，同时保留真实 H3/H4 泛音（旧版 HPS 极易误翻高八度）
          const h2Gain = typeof seg.strongH2 === 'number' ? seg.strongH2 : 2.1;
          s = (Math.sin(ph) * 0.24 + Math.sin(ph * 2) * (0.24 * h2Gain) + Math.sin(ph * 3) * 0.24 + Math.sin(ph * 4) * 0.14) * env * amp;
        } else {
          s = (Math.sin(ph) * 0.62 + Math.sin(ph * 2) * 0.28 + Math.sin(ph * 3) * 0.12) * env * amp;
        }
      }
      if (seg.humHz) {
        humPh += (2 * Math.PI * seg.humHz) / SR;
        s += Math.sin(humPh) * (seg.humAmp ?? 0.22);
      }
      out[cur + i] = s;
    }
    cur += n;
  }
  return out;
}

function evalBuf(pcm, lang = 'zh') {
  const frames = scanRecording(
    { length: pcm.length, numberOfChannels: 1, sampleRate: SR, getChannelData: () => pcm },
    detectPitchYIN
  );
  const take = measureTake(frames, pcm.length / SR, 'mic');
  return { take, report: buildLocalCoachReport(take, lang) };
}

// 1. 强胸声（H2 = 2.1 * H1）低男声乐句：MIDI 50 (146.8Hz) -> 55 (196.0Hz) -> 62 (293.7Hz)
{
  const pcm = synthSegs([
    { midi: 50, dur: 1.0, strongH2: 2.1 },
    { midi: 55, dur: 1.0, strongH2: 2.1 },
    { midi: 62, dur: 1.0, strongH2: 2.1 },
  ]);
  const zhRes = evalBuf(pcm, 'zh');
  const enRes = evalBuf(pcm, 'en');
  console.log('1. Strong chest H2>H1:', {
    zhRange: zhRes.report.vocalRange,
    enRange: enRes.report.vocalRange,
    absCents: zhRes.report.absCents,
    within: zhRes.report.within,
  });
  assert.equal(zhRes.report.vocalRange, 'D2 – D3', `Expected D2 – D3 in zh, got ${zhRes.report.vocalRange}`);
  assert.equal(enRes.report.vocalRange, 'D3 – D4', `Expected D3 – D4 in en, got ${enRes.report.vocalRange}`);
  assert.ok(zhRes.report.absCents !== null && zhRes.report.absCents < 10, `absCents=${zhRes.report.absCents}`);
  assert.equal(zhRes.report.within, 100);
}

// 2. 抗喷麦 45Hz 低噪 + 低电平(-26 dB)背景回声(MIDI 43) + 0.16s 孤立高八度毛刺(MIDI 79)
{
  const pcm = synthSegs([
    { midi: 0, dur: 0.45, humHz: 45, humAmp: 0.18 },       // 片头 45Hz 喷麦轰鸣
    { midi: 43, dur: 0.35, amp: 0.022 },                    // -25 dB 远场极轻底噪杂音
    { midi: 57, dur: 1.0, amp: 0.40, humHz: 50, humAmp: 0.06 }, // 真实演唱 A2/A3 (220Hz)
    { midi: 79, dur: 0.16, amp: 0.36 },                     // 0.16s 孤立高频/泛音毛刺
    { midi: 60, dur: 1.0, amp: 0.40 },                      // 真实演唱 C3/C4 (261.63Hz)
    { midi: 64, dur: 1.0, amp: 0.40 },                      // 真实演唱 E3/E4 (329.63Hz)
    { midi: 82, dur: 0.28, amp: 0.32 },                     // 0.28s 悬空离群高八度尖峰（距 E4 达 18 半音）
  ]);
  const zhRes = evalBuf(pcm, 'zh');
  const enRes = evalBuf(pcm, 'en');
  console.log('2. Robust vocalRange under hum + glitches:', {
    zhRange: zhRes.report.vocalRange,
    enRange: enRes.report.vocalRange,
    lowMidi: zhRes.take.lowMidi.toFixed(2),
    highMidi: zhRes.take.highMidi.toFixed(2),
  });
  assert.equal(zhRes.report.vocalRange, 'A2 – E3', `Expected A2 – E3 in zh, got ${zhRes.report.vocalRange}`);
  assert.equal(enRes.report.vocalRange, 'A3 – E4', `Expected A3 – E4 in en, got ${enRes.report.vocalRange}`);
}

// 3. 跨帧 Viterbi 平滑：稳定长音 MIDI 60 中途插入 2 帧极端强 H2 干扰（单帧易跳高八度），整段必须 0 八度跃变
{
  const pcm = synthSegs([
    { midi: 60, dur: 0.8, amp: 0.38 },
    { midi: 60, dur: 0.08, amp: 0.38, strongH2: 3.2 },
    { midi: 60, dur: 0.8, amp: 0.38 },
  ]);
  const { take, report } = evalBuf(pcm, 'zh');
  const validMidis = take.pool.map((f) => f.midi);
  const maxJump = validMidis.slice(1).reduce((mx, m, i) => Math.max(mx, Math.abs(m - validMidis[i])), 0);
  console.log('3. Viterbi stability:', { range: report.vocalRange, maxJump: maxJump.toFixed(2), within: report.within });
  assert.equal(report.vocalRange, 'C3');
  assert.ok(maxJump < 1.0, `Expected no octave jump, got maxJump=${maxJump}`);
  assert.equal(report.within, 100);
}

// 4. 全站双语自适应记谱 100% 统一验证（coach-engine / piano-keyboard / vocal-acoustics / index.html）
{
  // 默认无参保持国际科学记谱兼容
  assert.equal(noteName(60), 'C4');
  assert.equal(noteName(69), 'A4');
  // 中文声乐记谱 (中央 C = C3, A3 = 440Hz)
  assert.equal(noteName(60, 'zh'), 'C3');
  assert.equal(noteName(69, 'zh'), 'A3');
  assert.equal(stdMidiToVocalLabel(60, 'zh'), 'C3');
  assert.equal(stdMidiToVocalLabel(69, 'zh'), 'A3');
  // 英文国际 SPN (中央 C = C4, A4 = 440Hz)
  assert.equal(noteName(60, 'en'), 'C4');
  assert.equal(noteName(69, 'en'), 'A4');
  assert.equal(stdMidiToVocalLabel(60, 'en'), 'C4');
  assert.equal(stdMidiToVocalLabel(69, 'en'), 'A4');

  // 验证示例人声 WAV 在中文/英文下音域精确差 1 个记谱八度、物理 MIDI 完全同一
  const appSrc = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const demo = Function(
    'midiToFreq',
    appSrc.slice(appSrc.indexOf('function buildSampleVocalWav'), appSrc.indexOf('els.sampleDemoBtn?.addEventListener')) +
      ';return buildSampleVocalWav()'
  )((m) => 440 * 2 ** ((m - 69) / 12));
  const samples = Float32Array.from(new Int16Array(demo.arrayBuf, 44), (n) => n / 32768);
  const demoTake = measureTake(
    scanRecording({ length: samples.length, numberOfChannels: 1, sampleRate: 22050, getChannelData: () => samples }, detectPitchYIN),
    8
  );
  const demoZh = buildLocalCoachReport(demoTake, 'zh');
  const demoEn = buildLocalCoachReport(demoTake, 'en');
  console.log('4. Demo bilingual notation:', { zhRange: demoZh.vocalRange, enRange: demoEn.vocalRange });
  assert.equal(demoZh.vocalRange, 'C3 – A3');
  assert.equal(demoEn.vocalRange, 'C4 – A4');

  // 已移除「本段音域」展示栏，保留工具页记谱基准并禁止残留旧版本引用
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.ok(!html.includes('id="vocalRange"'), 'index.html must NOT render unreliable vocalRange card');
  assert.ok(!html.includes('id="vocalRangeStd"'), 'index.html must NOT render vocalRangeStd subtitle');
  assert.ok(html.includes('data-i18n="tuner_footnote"'), 'pitchPanel must display notation footnote');
  assert.ok(html.includes('data-i18n="kb_sub_2"'), 'keyboardPanel must display notation footnote');
  assert.ok(!html.includes('?v=144'), 'index.html must not contain stale ?v=144 references');
}

console.log('All VocoFix v143 pitch, robust vocalRange, Viterbi & bilingual C3/C4 notation tests PASSED.');
