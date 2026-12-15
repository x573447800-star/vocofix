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

const elements={};
const get=id=>elements[id]??={
  expanded:'false',getAttribute(){return this.expanded},
  setAttribute(key,v){this.expanded=v},addEventListener(){},scrollIntoView(){}
};
let replay=-1,takes=0;
const goal={value:'auto'};
const setup=new Function('elVF','goalSelect','els','seekAndPlayReportAudio',
  'const trVF=(a,b)=>a,guide=null,lastReport={issues:[{timestamp:"00:03",timestampSec:3}]};let isRecording=false;'+
  app.slice(app.indexOf('function phoneLabels()'))+
  ';setupPhone();return {busy(){isRecording=true},phoneLabels}')(get,goal,{recordBtn:{click(){takes++}}},sec=>replay=sec);
for(const id of ['vfEffects','vfOptions','vfMetrics']){
  get(id).onclick();assert.equal(get(id).expanded,'true');
  get(id).onclick();assert.equal(get(id).expanded,'false');
}
get('vfReplay').onclick();assert.equal(replay,3);
get('vfRetry').onclick();setup.busy();get('vfRetry').onclick();assert.equal(takes,1);
goal.value='60';goal.selectedOptions=[{textContent:'C4'}];get('vfRemember').checked=true;
setup.phoneLabels();assert.equal(get('vfMode').textContent,'C4 · 自动保存');
let source;
const narrow={matches:true};
const move=new Function('narrow','launcher','quick','direct',
  studio.slice(studio.indexOf('function placeImport()'),studio.indexOf('  placeImport();'))+';return placeImport')(
    narrow,{before(){source='actions'}},{prepend(){source='lane'}},{});
for(const mobile of [true,false,true]){
  narrow.matches=mobile;move();assert.equal(source,mobile?'actions':'lane');
}
console.log('Phone settings, review, retry guard and responsive import tests passed');
