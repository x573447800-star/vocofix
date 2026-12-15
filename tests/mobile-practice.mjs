import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=f=>readFileSync(new URL('../public/'+f,import.meta.url),'utf8');
const app=read('app.js'),studio=read('voloco-studio.js'),css=read('practice.css'),html=read('index.html');
for(const id of ['vfCapture','vfActions','vfShortcuts','vfMix','vfMixHint','vfBeatLane','vfVoiceLane','vfClock','vfDaily','vfTestMic']){
  assert.equal(html.split('id="'+id+'"').length,2,id);
}
const mode=app.slice(app.indexOf('function switchMode('),app.indexOf('function switchSubTool('));
const protect=studio.slice(studio.indexOf('    protectCapture(){'),studio.indexOf('    stopAll() {'));
for(const [recording,processingTake,isRec] of [[true,false,false],[false,true,false],[false,false,true]]){
 const els={statusText:{},recordBtn:{scrollIntoView(){}}},mixHint={};
 const invoke=new Function('isRecording','processingTake','isRec','els','mixHint',
 'const trVF=(a,b)=>b,tr=trVF,recBtn=els.recordBtn,volocoCtrl={'+protect+'};'+mode+';return switchMode("history");');
 assert.equal(invoke(recording,processingTake,isRec,els,mixHint),false);
 assert(els.statusText.textContent||mixHint.textContent);
}
const layout=app.slice(app.indexOf('  function positionShortcuts()'),app.indexOf('  positionShortcuts();'));
let position;
const elVF=id=>({id,after:(a,b)=>position=[id,a.id,b.id]});
const phone={matches:true};
const render=new Function('elVF','phone',layout+';return positionShortcuts')(elVF,phone);
for(const mobile of [true,false,true]){
 phone.matches=mobile;render();
 assert.deepEqual(position,[mobile?'vfCapture':'heroSub','vfShortcuts','vfDaily']);
}
assert(css.includes('#vfActions{order:-3;'));
assert(css.includes('env(safe-area-inset-bottom'));
assert(css.includes('#vfMix .mixActions{order:-5;'));
assert(css.includes('var(--vfHeight,100dvh)'));
let stop=0;
const finish=new Function('mediaRec','recBtn','recBeatSrc','const isRec=true;'+studio.slice(studio.indexOf('  function finishTake()'),studio.indexOf("  document.addEventListener('visibilitychange'",studio.indexOf('  function finishTake()')))+';return finishTake')({state:'recording',stop(){stop++;this.state='inactive'}},{},null);
finish();finish();assert.equal(stop,1);
console.log('Mobile DOM, responsive shortcut placement, switch guard and interruption tests passed');
