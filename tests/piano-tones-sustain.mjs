// VocoFix v151 — 4 款钢琴音色声学差异、零削波保护与真钢琴物理延音踏板回归实证测试
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  PIANO_TONES,
  playbackTone,
  synthesizePianoPCM,
  playManualKey,
  manualKeyboardGain,
  prepareLouderManualPCM,
  releaseSustainedVoices,
} from '../public/piano-keyboard.js';
import { detectPitchYIN } from '../public/yin-pitch.js';

const SR = 44100;

// 构造一条模拟原声三角钢琴采样（含基频 + 丰富高频泛音 + 真实立体声微差）用于测试 grand / felt / bright 声学塑形
function makeMockGrandSample(rootMidi = 60, sec = 2.8) {
  const n = Math.ceil(SR * sec);
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  const f = 440 * 2 ** ((rootMidi - 69) / 12);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const env = Math.min(1, t / 0.005) * Math.exp(-t * 1.1);
    let s = 0;
    for (let h = 1; h <= 12; h++) {
      s += (Math.sin(2 * Math.PI * f * h * t) / Math.pow(h, 0.95)) * Math.exp(-t * h * 0.25);
    }
    left[i] = s * env * 0.55;
    right[i] = (s * 0.94 + Math.sin(2 * Math.PI * f * 2 * t + 0.3) * 0.08) * env * 0.55;
  }
  return { root: rootMidi, left, right, start: 4, cents: 0, rate: SR };
}

// 计算高频相对能量比（> 1500Hz 高频差分能量 / 总能量，用于客观量化音色明暗度差异）
function measureBrightness(samples) {
  let total = 1e-12;
  let high = 1e-12;
  const alpha = 1 - Math.exp((-2 * Math.PI * 1500) / SR);
  let lp = 0;
  const end = Math.min(samples.length, Math.floor(SR * 0.45));
  for (let i = 0; i < end; i++) {
    const x = samples[i];
    lp += alpha * (x - lp);
    const hp = x - lp;
    total += x * x;
    high += hp * hp;
  }
  return high / total;
}

// 1. 验证 4 款音色元数据完整、高频声学特征显著区分、零削波且基频精准
{
  assert.deepEqual(PIANO_TONES.map((t) => t.id), ['grand','guitar','ukulele','violin','epiano']);
  const mockSample = makeMockGrandSample(60);
  const grand = synthesizePianoPCM(SR, 60, 2.2, 'grand', mockSample, false);
  const felt = synthesizePianoPCM(SR, 60, 2.2, 'felt', mockSample, false);
  const bright = synthesizePianoPCM(SR, 60, 2.2, 'bright', mockSample, false);
  const epiano = synthesizePianoPCM(SR, 60, 2.2, 'epiano', null, false);

  const bGrand = measureBrightness(grand.left);
  const bFelt = measureBrightness(felt.left);
  const bBright = measureBrightness(bright.left);
  const bEpiano = measureBrightness(epiano.left);

  console.log('1. Tone brightness ratios:', {
    felt: +bFelt.toFixed(4),
    grand: +bGrand.toFixed(4),
    bright: +bBright.toFixed(4),
    epiano: +bEpiano.toFixed(4),
  });

  // 暖音毡琴高频必须明显柔和于原声大钢琴；明亮舞台钢必须明显亮于原声大钢琴
  assert.ok(bFelt < bGrand * 0.55, `Expected felt (${bFelt}) much warmer than grand (${bGrand})`);
  assert.ok(bBright > bGrand * 1.45, `Expected bright (${bBright}) much brighter than grand (${bGrand})`);

  // 温暖电钢立体声反相 Tremolo 实证：左右声道非完全相同、无削波、且音高精确为中央 C (261.63 Hz ± 8 cents)
  let lrDiff = 0;
  for (let i = 0; i < 4096; i++) lrDiff += Math.abs(epiano.left[i] - epiano.right[i]);
  assert.ok(lrDiff > 5, 'Electric piano must produce authentic stereo tremolo spread');
  for (const [name, pcm] of [['grand', grand], ['felt', felt], ['bright', bright], ['epiano', epiano]]) {
    let peak = 0;
    for (let i = 0; i < pcm.left.length; i++) peak = Math.max(peak, Math.abs(pcm.left[i]), Math.abs(pcm.right[i]));
    assert.ok(peak > 0.25 && peak <= 0.85, `${name} peak ${peak} must be loud yet headroom-safe`);
    const pitch = detectPitchYIN(pcm.left.subarray(2048, 2048 + 4096), SR, { minFreq: 75, maxFreq: 1000, minRms: 0.003 });
    const cents = Math.abs(1200 * Math.log2(pitch.freq / 261.6256));
    assert.ok(cents < 8, `${name} pitch drift ${cents.toFixed(1)}c must be < 8c`);
  }
}

// 2. 验证真钢琴物理延音踏板行为：延音开 -> 多音叠和弦不断音 -> 松踏板 110ms 全部平滑制音；延音关 -> 新音切断旧音
{
  function makeMockCtx() {
    let t = 0;
    const mkParam = () => ({
      value: 1,
      cancelScheduledValues() {},
      setValueAtTime(v) { this.value = v; },
      linearRampToValueAtTime(v) { this.value = v; },
    });
    return {
      sampleRate: 22050,
      get currentTime() { return t; },
      advance(dt) { t += dt; },
      destination: {},
      createGain() { return { gain: mkParam(), connect(dest) { return dest; }, disconnect() {} }; },
      createBuffer(ch, len) {
        const chs = Array.from({ length: ch }, () => new Float32Array(len));
        return { getChannelData: (i) => chs[i], length: len };
      },
      createBufferSource() {
        return {
          buffer: null,
          stoppedAt: null,
          connect(dest) { return dest; },
          disconnect() {},
          start() {},
          stop(at) { this.stoppedAt = at; },
        };
      },
    };
  }

  // A. 延音开：依次按 C3(60) -> E3(64) -> G3(67)，三音全部共存不被互相切断
  const ctxSustain = makeMockCtx();
  const v1 = playManualKey(ctxSustain, 60, 2.6, true, 'epiano');
  ctxSustain.advance(0.25);
  const v2 = playManualKey(ctxSustain, 64, 2.6, true, 'epiano');
  ctxSustain.advance(0.25);
  const v3 = playManualKey(ctxSustain, 67, 2.6, true, 'epiano');
  assert.equal(v1.releasing, false, 'Sustain ON: note 1 must keep ringing');
  assert.equal(v2.releasing, false, 'Sustain ON: note 2 must keep ringing');
  assert.equal(v3.releasing, false, 'Sustain ON: note 3 must keep ringing');

  // 松开延音踏板：所有延响和弦音立即被 110ms 制音毡平滑收静
  ctxSustain.advance(0.2);
  const fakeBus = { voices: new Set([v1, v2, v3]) };
  const releasedCount = releaseSustainedVoices(fakeBus, ctxSustain.currentTime, 0.11);
  assert.equal(releasedCount, 3, 'Releasing sustain pedal must damp all 3 sustained notes');
  assert.ok(v1.releasing && v2.releasing && v3.releasing);
  assert.ok(Math.abs(v1.source.stoppedAt - (ctxSustain.currentTime + 0.116)) < 0.005);

  // B. 延音关：间隔 0.25s 弹新音时，前音立刻被 65ms 制音收尾
  const ctxDry = makeMockCtx();
  const d1 = playManualKey(ctxDry, 60, 1.25, false, 'epiano');
  ctxDry.advance(0.25);
  const d2 = playManualKey(ctxDry, 64, 1.25, false, 'epiano');
  assert.equal(d1.releasing, true, 'Sustain OFF: previous note must be damped on next distinct key');
  assert.equal(d2.releasing, false, 'Sustain OFF: new note must ring cleanly');
  console.log('2. Sustain pedal chord polyphony & damper release verified.');
}

// 3. 验证 UI 控件与中英双语属性完整性
{
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const kb=readFileSync(new URL('../public/piano-keyboard.js',import.meta.url),'utf8');
  assert.ok(!html.includes('id="pianoToneBar"'),'four individual buttons removed');
  assert.ok(html.includes('id="grandStatus" class="drill-tone-badge')&&html.includes('id="grandStatusText"'));
  assert.ok(html.includes('id="freePianoSustainBtn"'));
  assert.ok(html.includes('id="drillToneBadge"'));
  assert.ok(html.includes('id="grandRetrySample"')&&kb.includes("grandRetrySample?.addEventListener('click', () => prepareGrand())"));
  assert.ok(kb.includes("grandStatusBtn?.addEventListener('click',openInstrumentPicker)")&&kb.includes('drillToneBadge?.addEventListener'));
  assert.deepEqual(PIANO_TONES.map(t=>t.id),['grand','guitar','ukulele','violin','epiano']);

}

assert.equal(manualKeyboardGain(0.25), 3);
assert.ok(manualKeyboardGain(0.5) > 1.5);
const quiet = prepareLouderManualPCM({left:new Float32Array(512).fill(.1),right:new Float32Array(512).fill(.1)});
assert.ok(Math.abs(quiet.left[100] * manualKeyboardGain(quiet.remaining[0]) - .3)<1e-6);
for(const tone of ['grand','felt','bright','epiano']){
  const p=synthesizePianoPCM(SR,60,2.2,tone,tone==='epiano'?null:makeMockGrandSample(),true);
  const rms=x=>Math.sqrt(x.reduce((sum,v)=>sum+v*v,0)/x.length);
  const oldLevel=rms(p.left)*Math.min(1.5,.96/Math.max(.1,p.remaining[0]));
  const louder=prepareLouderManualPCM(p),gain=manualKeyboardGain(louder.remaining[0]);
  const newLevel=rms(louder.left)*gain;
  assert.ok(louder.remaining[0]*gain<=.960001,tone+' output over peak limit');
  assert.ok(newLevel>oldLevel*1.10,tone+' RMS should be louder');
  const pitch=detectPitchYIN(louder.left.subarray(2048,6144),SR,{minFreq:75,maxFreq:1000,minRms:.003});
  assert.ok(Math.abs(1200*Math.log2(pitch.freq/261.6256))<8,tone+' pitch unchanged');
  console.log(tone,'relative RMS:',(newLevel/oldLevel).toFixed(2),'peak:',(louder.remaining[0]*gain).toFixed(3));
}
assert.ok(manualKeyboardGain(2) * 2 <= 0.96 + 1e-9);
console.log('PASS: VocoFix v151 4 piano tones (Grand / Felt / Bright / Electric Piano), sustain pedal physics & UI checks passed.');

// v181：新拨弦与弓弦音色使用同一基本单音频率，不更改练声音阶，且不同音色形状有区别。
for(const midi of [48,60,72,84]){
  const sounds=['guitar','ukulele','violin'].map(t=>synthesizePianoPCM(SR,midi,1.2,t,null,true).left);
  for(const v of sounds){
    assert.ok(v.every(Number.isFinite));assert.ok(Math.max(...v.subarray(0,8192).map(Math.abs))>.1);assert.ok(Math.max(...v.map(Math.abs))<=.62);
    const aim=440*2**((midi-69)/12),pitch=detectPitchYIN(v.subarray(2048,6144),SR,{minFreq:75,maxFreq:1600,minRms:.003});
    assert.ok(Math.abs(1200*Math.log2(pitch.freq/aim))<12,'modeled instrument must preserve target pitch');
  }
  assert.ok(sounds[0].some((x,i)=>Math.abs(x-sounds[1][i])>.05));
  assert.ok(sounds[1].some((x,i)=>Math.abs(x-sounds[2][i])>.05));
}
console.log('v181 three modeled practice timbres distinct and peak guarded');

// v196：第 1 个大钢琴恢复使用 Salamander 真实采样（不再重定向至模拟电钢），保持音准、零削波与无爆音。
assert.equal(playbackTone('grand'),'grand');
assert.equal(playbackTone('epiano'),'epiano');
assert.equal(PIANO_TONES[0].usesSample,true);
assert.equal(PIANO_TONES[0].nameZh,'原声大钢琴');
{
  const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
  assert.ok(html.includes('data-instrument="grand" aria-label="原声大钢琴"'));
  assert.ok(!html.includes('舞台电钢（模拟）'));
}
for(const midi of [48,60,72,84]){
  const sampled=prepareLouderManualPCM(synthesizePianoPCM(SR,midi,1.6,'grand',makeMockGrandSample(midi),true));
  const synthStage=prepareLouderManualPCM(synthesizePianoPCM(SR,midi,1.6,'stage',null,true));
  const gain=manualKeyboardGain(sampled.remaining[0]);
  const pitch=detectPitchYIN(sampled.left.subarray(2048,6144),SR,{minFreq:75,maxFreq:2200,minRms:.003});
  assert.ok(sampled.left.every(Number.isFinite)&&sampled.right.every(Number.isFinite));
  assert.ok(Math.abs(1200*Math.log2(pitch.freq/(440*2**((midi-69)/12))))<8,'grand sample pitch must stay accurate');
  assert.ok(sampled.remaining[0]*gain<=.960001,'grand sample peak must stay guarded');
  assert.ok(Math.abs(sampled.left[0])<.00001&&Math.abs(sampled.left.at(-1))<.00001,'grand sample edges must be click-free');
  assert.ok(sampled.left.some((x,i)=>Math.abs(x-synthStage.left[i])>.05),'grand sample waveform must differ from modeled stage epiano');
}
console.log('v196 real Salamander grand piano sample restored and verified');

// v197：切到其他乐器再次打开乐器弹窗时，焦点落在对话框自身，不自动聚焦点亮第 1 个三角钢琴图标。
{
  const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
  const kb=readFileSync(new URL('../public/piano-keyboard.js',import.meta.url),'utf8');
  const css=readFileSync(new URL('../public/practice.css',import.meta.url),'utf8');
  assert.ok(html.includes('<dialog id="instrumentPicker" tabindex="-1"'), 'dialog must accept programmatic focus');
  assert.ok(kb.includes('instrumentPicker.showModal();') && kb.includes('instrumentPicker.focus({ preventScroll: true });'), 'openInstrumentPicker must move focus off first grand button');
  assert.ok(css.includes('#instrumentPicker:focus{outline:none}'), 'dialog focus ring suppressed cleanly');
  console.log('v197 instrument picker auto-focus guard verified');
}
