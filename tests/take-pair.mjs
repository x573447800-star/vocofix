import assert from 'node:assert/strict';
import {createPair} from '../public/take-pair.js';
const controls={};
const get=id=>controls[id]??={};
globalThis.document={getElementById:get};
globalThis.window=globalThis;
window.addEventListener=()=>{};
let live=0, audio;
Object.defineProperty(globalThis,'navigator',{value:{mediaDevices:{async getUserMedia(){
  live++;
  return {getTracks:()=>[{stop:()=>live--}]};
}}}});
globalThis.MediaRecorder=class {
  start(){this.state='recording';}
  stop(){this.state='inactive';queueMicrotask(()=>{this.ondataavailable({data:new Blob(['song'])});this.onstop();});}
};
globalThis.Audio=class {
  constructor(src){this.src=src;audio=this;}
  async play(){}
  pause(){this.paused=true;}
};
const pair=createPair({querySelector:id=>get(id.slice(1))},()=>{});
pair.open('hum',true);
const click=id=>get(id).onclick();
async function take(id){
  await click(id);
  assert.equal(live,1);
  assert.ok(get('warmupModalGoBtn').disabled);
  await new Promise(r=>setTimeout(r,550));
  await click(id);
  assert.equal(live,0);
}
await take('take0');
assert.ok(get('hearBoth').disabled);
await take('take1');
assert.ok(!get('hearBoth').disabled);
click('hearBoth');
const first=audio.src;
audio.onended();
const second=audio.src;
assert.notEqual(first,second);
audio.onended();
pair.close();
pair.open('trill',true);
assert.ok(get('hear0').disabled);
pair.open('hum',true);
await take('take0');
click('hearBoth');
assert.notEqual(audio.src,first);
audio.onended();
assert.equal(audio.src,second);
click('emptyPair');
assert.ok(audio.paused && get('hearBoth').disabled);
const pending=click('take0');
pair.close();
await pending;
assert.equal(live,0);
console.log('Pair playback, retake, isolation, cleanup passed');
