// node tests/diagnosis.mjs
import assert from 'node:assert/strict';
import {measureTake,buildLocalCoachReport,noteName,scanRecording} from '../public/coach-engine.js';
import {detectPitchYIN} from '../public/yin-pitch.js';
const inspect=(midi,goal=null)=>{
  const frames=midi.map((m,i)=>({midi:m,rms:m>0?.1:0,t:i*.04}));
  return buildLocalCoachReport(measureTake(frames,frames.length*.04),'zh',goal);
};
const seq=(n,m)=>Array(n).fill(m);
assert.equal(noteName(60),'C4');
assert.equal(noteName(69),'A4');
for(const noSignal of [[],seq(80,-1),seq(10,60),[60,61,-1,58,59,-1]]){
  const r=inspect(noSignal);
  assert.equal(r.within,null);
  assert.equal(r.avgCents,null);
  assert.equal(r.vocalRange,'—');
  assert.deepEqual(r.hotspots,[]);
}
const notes=[...seq(10,60.15),...seq(10,62.15),...seq(10,-1),...seq(25,64.15)];
const auto=inspect(notes);
assert.equal(auto.within,100);
assert.equal(auto.rows.length,3);
assert.equal(auto.rows[1].start,.4);
assert.equal(auto.rows[2].start,1.2);
assert.equal(auto.avgCents,15);
const fixed=inspect(notes,60);
assert.equal(fixed.within,22);
assert.equal(fixed.rows[2].cents,415);
assert.equal(fixed.issues[0].timestampSec,1.2);
assert.equal(fixed.held,1);
assert.equal(fixed.longWidth,0);
assert.equal(inspect(notes,69).within,0);
const alternating=inspect([...seq(20,59.66),...seq(20,-1),...seq(20,60.34)],60);
assert.equal(alternating.avgCents,0);
assert.equal(alternating.absCents,34);
assert.equal(alternating.within,0);
for(const sampleRate of [44100,48000,96000]){
  for(const m of [36,45,57,60,64,69,72,84,96]){
    const x=Float32Array.from({length:Math.ceil(sampleRate*1.25)},(_,i)=>.12*Math.sin(i*2*Math.PI*440*2**((m-69)/12)/sampleRate));
    const frames=scanRecording({length:x.length,numberOfChannels:2,sampleRate,getChannelData:c=>c?x:new Float32Array(x.length)},detectPitchYIN);
    const r=buildLocalCoachReport(measureTake(frames,1.25),'en',m);
    assert.ok(r.absCents!==null&&r.absCents<8);
    assert.equal(r.within,100);
  }
}
console.log('Passed silence, short takes, rests, split notes, goal changes, offset cancellation, stereo and tone tests.');
import {readFileSync} from 'node:fs';
const src=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
const demo=Function('midiToFreq',src.slice(src.indexOf('function buildSampleVocalWav'),src.indexOf('els.sampleDemoBtn?.addEventListener'))+';return buildSampleVocalWav()')(m=>440*2**((m-69)/12));
const samples=Float32Array.from(new Int16Array(demo.arrayBuf,44),n=>n/32768);
const take=measureTake(scanRecording({length:samples.length,numberOfChannels:1,sampleRate:22050,getChannelData:()=>samples},detectPitchYIN),8);
const r=buildLocalCoachReport(take,'zh');
console.log(r.rows,r.scores,r.within,buildLocalCoachReport(take,'zh',60).within);
assert.ok(r.rows.some(x=>x.cents < -20 && x.start>=2.8));
assert.ok(r.issues.some(x=>x.key==='jump'));
assert.ok(r.within>buildLocalCoachReport(take,'zh',60).within);
const fade=buildLocalCoachReport(measureTake(seq(50,60).map((midi,i)=>({midi,t:i*.04,rms:i<25?.2:.1})),2),'zh');
assert.equal(fade.levelChange,-6);

// === VocoFix v129 双引擎 DSP 频谱显微镜对照回归断言（绝不锁死 75-98 假分） ===
{
  const sr = 44100;
  const synth = (segs) => {
    const out = new Float32Array(Math.floor(segs.reduce((a, b) => a + b.dur, 0) * sr));
    let cur = 0, ph = 0, seed = 1337;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    for (const seg of segs) {
      const n = Math.floor(seg.dur * sr);
      for (let i = 0; i < n && cur + i < out.length; i++) {
        const t = i / sr, prog = i / Math.max(1, n - 1);
        const hz = 440 * 2 ** ((seg.midi + (seg.drift || 0) * prog - 69) / 12);
        ph += (2 * Math.PI * hz * (1 + Math.sin(2 * Math.PI * (seg.vibHz || 5) * t) * (seg.vib || 0.003))) / sr;
        const env = Math.min(1, t / 0.04) * Math.min(1, (seg.dur - t) / 0.06) * (1 - (seg.drop || 0) * prog);
        let s = seg.harsh
          ? Math.sin(ph) * 0.25 + Math.sin(ph * 6) * 0.45 + Math.sin(ph * 7) * 0.45 + Math.sin(ph * 8) * 0.35
          : Math.sin(ph) * 0.65 + Math.sin(ph * 2) * 0.22 + Math.sin(ph * 3) * 0.08;
        if (seg.noise) s += rnd() * seg.noise;
        out[cur + i] = s * env * 0.45;
      }
      cur += n;
    }
    return out;
  };
  const evalClip = (pcm) => {
    const fr = scanRecording({ length: pcm.length, numberOfChannels: 1, sampleRate: sr, getChannelData: () => pcm }, detectPitchYIN);
    return buildLocalCoachReport(measureTake(fr, pcm.length / sr), 'zh');
  };
  const rGood = evalClip(synth([{ midi: 60, dur: 1.2 }, { midi: 64, dur: 1.4 }, { midi: 67, dur: 1.4 }]));
  const rBad = evalClip(synth([{ midi: 60, dur: 1.2 }, { midi: 62 - 0.36, dur: 1.2 }, { midi: 69 - 0.38, dur: 1.6, harsh: true, vib: 0.025, vibHz: 8.5 }]));
  const rAir = evalClip(synth([{ midi: 60, dur: 1.2, noise: 0.3 }, { midi: 64, dur: 1.8, noise: 0.45, drop: 0.8, drift: -0.35 }]));
  console.log('DSP acoustic contrast:', {
    goodPitch: rGood.overallScore,
    badPitch: rBad.overallScore,
    goodHarshDb: rGood.acousticDigest.avgHarshDb,
    badHarshDb: rBad.acousticDigest.avgHarshDb,
    goodHnrDb: rGood.acousticDigest.avgHnrDb,
    airHnrDb: rAir.acousticDigest.avgHnrDb,
  });
  assert.ok(rGood.overallScore >= 95, `Good take >= 95, got ${rGood.overallScore}`);
  assert.ok(rBad.overallScore <= 68, `Strained off-pitch take <= 68, got ${rBad.overallScore}`);
  assert.ok(rBad.acousticDigest.avgHarshDb > rGood.acousticDigest.avgHarshDb + 14, 'Harshness dB must spike on strained harmonics');
  assert.ok(rAir.acousticDigest.avgHnrDb < rGood.acousticDigest.avgHnrDb - 10, 'HNR dB must drop on breathy noise');
  assert.ok(rGood.acousticDigest && rGood.acousticDigest.noteSpans.length >= 3, 'acousticDigest ready for Gemini');
  console.log('DSP spectral contrast & digest assertions passed!');
}
