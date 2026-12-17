import assert from 'node:assert/strict';
import {renderHistoryList} from '../public/suno-features.js';
const records = [
 {id:11,title:'麦克风清唱',hasAudio:true,ts:'12/13/2026',measurementVersion:4,overallScore:86,vocalRange:'C3–G3',reference:'C3',held:1.5,longWidth:18,leaps:2},
 {id:12,title:'<b>'+ '练声'.repeat(80) +'</b>',hasAudio:false,ts:'12/12/2026'}
];
globalThis.localStorage={getItem:key=>key==='vc_lang'?'zh':JSON.stringify(records)};
const nodes={};
function stub(){return {dataset:{},replaceChildren(){},append(){},addEventListener(){},querySelector:stub,querySelectorAll:()=>[]}}
globalThis.document={getElementById:id=>nodes[id]??=stub(),createElement:stub,querySelector:stub};
renderHistoryList();
const markup=nodes.historyList.innerHTML;
for(const text of ['麦克风清唱','data-play-id="11"', 'data-save-id="11"', 'data-del-id="11"','无音频','&lt;b&gt;','<dd>1.5s</dd>','<dd>18¢</dd>','<dd>2</dd>','C3–G3']) assert.ok(markup.includes(text),text);
records.length=0;
renderHistoryList();
assert.match(nodes.historyList.innerHTML,/去录音/);
console.log('History rendering and empty state passed');
