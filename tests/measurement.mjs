import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {measureTake,scanRecording,buildLocalCoachReport} from '../public/coach-engine.js';
import {detectPitchYIN} from '../public/yin-pitch.js';
import {encodeWav,transformBacking} from '../public/voloco-studio.js';
globalThis.AudioBuffer=class {
 constructor({length,numberOfChannels,sampleRate}){Object.assign(this,{length,numberOfChannels,sampleRate,duration:length/sampleRate});this.a=Array.from({length:numberOfChannels},()=>new Float32Array(length))}
 getChannelData(i){return this.a[i]}
}
function tone(f,seconds=2,sr=48000){
 const a=new AudioBuffer({length:seconds*sr,sampleRate:sr,numberOfChannels:1});
 for(let i=0;i<a.length;i++)a.a[0][i]=.25*Math.sin(2*Math.PI*f*i/sr);
 return a;
}
const measure=b=>measureTake(scanRecording(b,detectPitchYIN),Math.min(30,b.duration));
for(let f of [110,220,440,466.164,450,880,0]){
 const m=measure(tone(f,6)),r=buildLocalCoachReport(m),a=buildLocalCoachReport(m,'en',69);
 console.log(f,r.overallScore,r.scores.registerBlend,a.overallScore);
 assert.equal(r.scores.registerBlend,'—');assert.equal(r.scores.breathSupport,'—');assert.equal(r.scores.throatRelaxation,'—');
 if(f===440)assert.equal(a.overallScore,100);
 if(f===466.164)assert.equal(a.overallScore,0);
 if(f===0)assert.equal(r.overallScore,'—')
}
const melody=notes=>measureTake(notes.flatMap((m,k)=>Array.from({length:25},(_,i)=>({midi:m,t:k+i/25,rms:.2}))),notes.length);
const ref=melody([60,64,67]),wrong=melody([60,63,67]);
assert.equal(buildLocalCoachReport(ref,'zh',null,ref).overallScore,100);
assert.equal(buildLocalCoachReport(wrong,'en',null,ref).overallScore,67);
assert.equal(buildLocalCoachReport(ref).leaps,2);
assert.equal(buildLocalCoachReport(measure(tone(220,.75))).overallScore,'—')
const src=tone(220);
for(const [speed,key] of [[.75,0],[1,3],[1.25,-3]]){
 const b=await transformBacking(src,speed,key);
 assert(Math.abs(b.duration-2/speed)<.01);
 const midi=measure(b).spans[0].mid;console.log(speed,key,midi);assert(Math.abs(midi-57-key)<.15)
}
const read=f=>readFileSync(new URL('../public/'+f,import.meta.url),'utf8');
const app=read('app.js'),html=read('index.html'),sw=read('sw.js');
for(const [,id] of app.matchAll(/elVF\('([^']+)'\)/g))assert(html.includes('id="'+id+'"'),id);
for(const f of ['app.js','voloco-studio.js','suno-features.js','piano-keyboard.js','index.html'])
 for(const [,file] of read(f).matchAll(/['"](\.\/[^?'" ]+\.(?:js|css)\?v=\d+)['"]/g))assert(sw.includes(file),file)
const makeClip=new Function('encodeWav',app.slice(app.indexOf('function practiceClip('),app.indexOf("elVF('vfAI').onclick"))+';return practiceClip')(encodeWav);
assert.equal(makeClip(tone(220,37)).size,44+30*48000*2)
console.log('Guide, hold, pitch, tempo, key, audio clipping, UI IDs & offline asset checks passed');

// v176：音准页参考音只启动真实基频的正弦振荡器；分析对照音仍保留原来的第二谐波。
{
  const oscillators=[],ramps=[];
  const osc=()=>({frequency:{value:0},connect(n){return n},start(){},stop(){}});
  const gain=()=>({gain:{setValueAtTime(...x){ramps.push(x)},linearRampToValueAtTime(...x){ramps.push(x)},exponentialRampToValueAtTime(...x){ramps.push(x)}},connect(n){return n}});
  const CT=function(){this.state='running';this.currentTime=0;this.destination={};this.createOscillator=()=>{const n=osc();oscillators.push(n);return n};this.createGain=gain;this.close=async()=>{}};
  const ref=new Function('window','ensureAudioSession','mobilePlayback','guideEnvelope','setTimeout','resumePlaybackContext','closeAudioContext',
    'let currentMobileTone;'+app.slice(app.indexOf('async function playReferenceTone('),app.indexOf("goalSelect?.addEventListener('change'",app.indexOf('async function playReferenceTone(')))+';return playReferenceTone')({AudioContext:CT},()=>{},false,()=>{},()=>{},async()=>true,()=>{});
  await ref(440,1.25,true);assert.equal(oscillators.length,1);assert.equal(oscillators[0].type,'sine');assert.equal(oscillators[0].frequency.value,440);assert.ok(ramps.length>=4);
  oscillators.length=0;await ref(261.6256,1.2,false);assert.equal(oscillators.length,2);assert.deepEqual(oscillators.map(o=>o.frequency.value),[261.6256,523.2512]);
  assert.ok(app.includes('playReferenceTone(midiToFreq(targetMidi), 1.25, true)'));
  console.log('Tuner fork single fundamental and original analysis reference preserved');
}
