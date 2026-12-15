import {getMic,meterTest,makeRecorder,micHint} from '../public/mic.js';
import assert from 'node:assert/strict';
globalThis.window=globalThis;
globalThis.self=globalThis.top=window;
window.addEventListener=()=>{};
globalThis.document={addEventListener(){}};
let calls=0,stops=0;
const stream={getTracks:()=>[{stop:()=>stops++}]};
Object.defineProperty(globalThis,'navigator',{value:{mediaDevices:{getUserMedia:async opts=>{
  calls++;if(opts.audio!==true)throw {name:'OverconstrainedError'};
  return stream;
}}}});
assert.equal(await getMic(),stream);assert.equal(calls,2);
const open=navigator.mediaDevices.getUserMedia;
navigator.mediaDevices.getUserMedia=async()=>{calls++;throw {name:'NotAllowedError'}};
await assert.rejects(getMic(),{name:'NotAllowedError'});assert.equal(calls,3);
window.top={};await assert.rejects(getMic(),{name:'PreviewBlocked'});window.top=window;
navigator.mediaDevices.getUserMedia=open;
assert.throws(()=>makeRecorder(stream),{name:'NoRecorder'});
assert.match(micHint({name:'NotFoundError'}),/没有找到/);
assert.match(micHint({name:'NotAllowedError'}),/权限/);
let level=.04,tick;
globalThis.setInterval=fn=>{tick=fn;return 123};
globalThis.AudioContext=class{state='suspended';async resume(){this.state='running'}createAnalyser(){return {fftSize:20,getFloatTimeDomainData:b=>b.fill(level)}}createMediaStreamSource(){return {connect(){}}}async close(){}};
const b={},s={};meterTest(b,s,()=>true,()=>false);
for(level of [.04,0]){await b.onclick();for(let i=0;i<30;i++)tick();assert.match(s.textContent,level?/已收到声音/:/很弱/);assert.equal(b.disabled,false)}
assert.equal(stops,2);
console.log('PASS: constraints, permissions, embedding, encoder, levels, silence, cleanup')