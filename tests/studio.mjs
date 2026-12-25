import assert from 'node:assert/strict';
import {mixDuration,encodeWav,createStudioClockCapture,estimateStudioSyncMs,computeVocalSyncPlan,createLouderReportPreview,formatStudioElapsed,studioVocalBoost} from '../public/voloco-studio.js';
const wet={reverb:38,bypass:false};
assert.equal(mixDuration({duration:4},{duration:27},wet),27);
assert.equal(mixDuration({duration:9},{duration:3},wet),11.25);
assert.equal(mixDuration({duration:9},null,{bypass:true}),9);
assert.equal(mixDuration(null,{duration:18},wet),18);
const wav=encodeWav({numberOfChannels:2,sampleRate:48000,length:2,getChannelData:i=>i?[1,0]:[-2,2]});
const data=await wav.arrayBuffer();
const view=new DataView(data);
assert.equal(data.byteLength,52);
assert.equal(Buffer.from(data).toString('ascii',0,4),'RIFF');
assert.equal(Buffer.from(data).toString('ascii',8,12),'WAVE');
assert.equal(view.getUint16(22,true),2);
assert.equal(view.getUint32(24,true),48000);
assert.equal(view.getUint16(34,true),16);
assert.deepEqual([44,46,48,50].map(i=>view.getInt16(i,true)),[-32768,16383,32767,0]);
console.log('Mix duration, WAV header, stereo interleaving and peak scaling passed');

// v165：模拟同一采样时钟的双通道录音；启动标记和伴奏同一采样时间。
{
  const sources=[], links=[];
  let proc;
  const node=()=>({gain:{value:1},connect(to,out=0,input=0){links.push({from:this,to,out,input});return to},disconnect(){this.disconnected=true}});
  const ctx={
    sampleRate:1000,currentTime:0.5,destination:node(),
    createGain:node,createMediaStreamSource:node,createChannelMerger:node,
    createScriptProcessor(){proc=node();return proc},
    createBufferSource(){const n=node();n.start=at=>n.startedAt=at;n.stop=()=>n.stopped=true;sources.push(n);return n},
    createBuffer(ch,len,sr){const arrays=Array.from({length:ch},()=>new Float32Array(len));return {numberOfChannels:ch,length:len,sampleRate:sr,duration:len/sr,getChannelData:i=>arrays[i]}}
  };
  const beat=ctx.createBuffer(1,3000,1000);
  let beatStart=-1,stops=0;
  const rec=createStudioClockCapture(ctx,{},beat,0.65,at=>beatStart=at);
  rec.onstop=()=>stops++;
  const feed=(voice,ref,output=new Float32Array(512))=>proc.onaudioprocess({inputBuffer:{getChannelData:i=>i?ref:voice},outputBuffer:{getChannelData:()=>output}});
  const waiting=rec.waitReady(100);
  const speakerOutput=new Float32Array(512).fill(1);
  feed(new Float32Array(512),new Float32Array(512),speakerOutput);
  assert.ok(await waiting,'processor must be preflighted before starting');
  assert.ok(speakerOutput.every(x=>x===0),'voice and marker never monitored');
  rec.start();
  assert.equal(sources[0].startedAt,sources[1].startedAt);
  assert.ok(Number.isFinite(sources[0].startedAt),'backing starts without waiting for next processor callback');
  feed(new Float32Array(512),new Float32Array(512));
  assert.equal(beatStart,sources[0].startedAt);
  assert.equal(links.some(l=>l.from===sources[1]&&l.to===ctx.destination),false,'marker must never go to speaker');
  const voice=new Float32Array(512),ref=new Float32Array(512);
  ref.fill(1,20,148);voice[225]=0.75;
  feed(voice,ref);
  rec.stop();rec.stop();await Promise.resolve();
  assert.equal(stops,1);
  assert.equal(rec.recordedBuffer.length,492);
  const out=rec.recordedBuffer.getChannelData(0);
  assert.equal(out.findIndex(x=>x>0.5),205,'raw voice relative to exact marker');
  const plan=computeVocalSyncPlan(-205,rec.recordedBuffer.duration,true);
  assert.equal(plan.vocalOffsetSec,0.205);
  assert.equal(plan.vocalDelaySec,0);
  assert.equal(estimateStudioSyncMs({baseLatency:0.02,outputLatency:0.03},{getSettings:()=>({latency:0.08})}),-140);
  assert.equal(estimateStudioSyncMs({},{}),-100);
  assert.equal(computeVocalSyncPlan(-620,2,true).vocalOffsetSec,0.62);
  assert.equal(computeVocalSyncPlan(250,2,true).vocalDelaySec,0.25);
  assert.equal(mixDuration({duration:4},{duration:1},{bypass:true,syncMs:-620}),3.38);
  assert.ok(proc.onaudioprocess===null&&sources.every(n=>n.stopped));
  // 清唱也能使用同一 PCM 录音流程，无伴奏时不需要起点标记。
  const stalled=createStudioClockCapture(ctx,{},beat,.65);
  assert.equal(await stalled.waitReady(10),false,'stalled processor must select native fallback');
  stalled.dispose();
  assert.equal(proc.onaudioprocess,null);
  const solo=createStudioClockCapture(ctx,{},null,0);
  solo.start();const dry=new Float32Array(512);dry[100]=0.6;
  feed(dry,new Float32Array(512));solo.stop();await Promise.resolve();
  assert.equal(solo.recordedBuffer.length,512);
  assert.equal(solo.recordedBuffer.getChannelData(0).findIndex(x=>x>.5),100);
  assert.equal(solo.backingSrc,null);
  console.log('v165: common-clock start marker, dry vocal alignment, stopped once, extended sync range');
}

// v173：分析回放单独增益，不修改原数据或时长。
{
  const original=new Float32Array([0,.1,-.05,0]);
  const preview=createLouderReportPreview({length:4,sampleRate:48000,numberOfChannels:1,getChannelData:()=>original});
  assert.equal(preview.gain,4);
  assert.deepEqual([...original],[0,Math.fround(.1),Math.fround(-.05),0]);
  const wav=new DataView(await preview.blob.arrayBuffer());
  assert.equal(wav.getUint32(40,true),8);
  assert.ok(Math.abs(wav.getInt16(46,true)/32767-.4)<.001);
  assert.equal(createLouderReportPreview({length:4,sampleRate:48000,numberOfChannels:1,getChannelData:()=>original},2),null);
  const peaked=new Float32Array([0,.98,-.9,0]);
  assert.equal(createLouderReportPreview({length:4,sampleRate:48000,numberOfChannels:1,getChannelData:()=>peaked}),null);
  console.log('v173: standalone dry recording and playback-only gain passed');
}

// v176：录制时长按单调时钟显示，跨分钟正确，输入异常不为负。
for(const [ms,label] of [[0,'00:00'],[999,'00:00'],[1000,'00:01'],[61234,'01:01'],[3600000,'60:00'],[-10,'00:00'],[NaN,'00:00']])assert.equal(formatStudioElapsed(ms),label);
console.log('Studio elapsed time formatting passed');

const quietTake=new Float32Array([0,.12,-.18,0]);
assert.equal(studioVocalBoost({length:quietTake.length,numberOfChannels:1,getChannelData:()=>quietTake}),2);
assert.deepEqual([...quietTake],[0,Math.fround(.12),Math.fround(-.18),0]);
assert.equal(studioVocalBoost({length:2,numberOfChannels:1,getChannelData:()=>new Float32Array([0,.95])}),1);
assert.equal(studioVocalBoost({length:2,numberOfChannels:1,getChannelData:()=>new Float32Array([0,0])}),1);
console.log('v181 recorded vocal boost limited to 2x, original unchanged');
