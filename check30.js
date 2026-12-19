// Shared by the in-app check and the standalone QR link. No microphone request until Start.
import { detectPitchYIN } from './yin-pitch.js?v=145';
import { scanRecording } from './coach-engine.js?v=146';
export function mountVoiceCheck(host, dialog=null) {
 host.replaceChildren();
 const root=host.attachShadow({mode:'open'});
 root.innerHTML=`<style>

*{box-sizing:border-box}
[hidden]{display:none!important}
:host{display:block;color-scheme:dark;--ice:#ff9363;--muted:#b9b7ba;--line:#ffffff1c;--shade:#242426}
.page{background:radial-gradient(ellipse 90% 620px at 44% -80px,#442116,transparent),#101011;color:#fffaf7;font:16px/1.52 system-ui,-apple-system,"PingFang SC",sans-serif;margin:0 auto;max-width:560px;padding:calc(12px + env(safe-area-inset-top)) 18px calc(26px + env(safe-area-inset-bottom));min-height:100svh}
button,a,label{font:inherit;color:inherit;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent}
button{background:#ffffff0d;border:0;padding:10px 14px;min-height:44px;float:none;border-radius:14px;font-size:.94rem}
button:disabled{opacity:.58}
button:active{transform:scale(.98)}
button:focus-visible,summary:focus-visible{outline:2px solid var(--ice)}
#top,.between,.logo,.start,.pills,.reviewRow{display:flex;align-items:center}
#top,.between{justify-content:space-between;gap:10px}
#top{min-height:44px;margin-bottom:14px}
#top button{background:none;color:#d8d4d2;padding:6px 0 6px 10px;font-size:.9rem}
.logo{font-weight:750;font-size:1.25rem;letter-spacing:-.8px;gap:9px}
.logo svg{width:31px;height:31px}
.privacy,.muted,#test p,.score p,.tip{color:var(--muted)}
.privacy{font-size:.84rem;display:flex;align-items:center;gap:5px}
#test h1,#score h1{font-size:clamp(1.65rem,7vw,2rem);line-height:1.25;letter-spacing:-.035em;margin:0 0 9px;font-weight:720}
#test p,#score p{font-size:1rem;line-height:1.5;margin:0}
#intro{text-align:center;padding-top:10px}
#ringWrap{position:relative;height:clamp(155px,26svh,245px);margin:6px auto;display:grid;place-items:center;isolation:isolate}
#surface{position:absolute;width:100%;height:100%;inset:0;z-index:-1}
.dial{height:78%;aspect-ratio:1;position:absolute;display:grid;place-items:center;background:#171718ef;border-radius:50%;box-shadow:0 0 45px #ff8a5921,inset 0 0 20px #ffa5661c}
.dial svg{position:absolute;width:100%;height:100%;transform:rotate(-90deg);inset:0}
#count{font-weight:650;font-size:clamp(2.45rem,6.8svh,3.6rem);font-variant-numeric:tabular-nums;letter-spacing:-.04em;line-height:1}
.dial div{text-align:center;display:grid;gap:5px}
#unit{font-size:.85rem;color:#ebe6e3}
#test .start,.start{width:100%;justify-content:center;gap:10px;font-size:1.1rem;font-weight:680;border-radius:17px;min-height:56px;box-shadow:0 6px 24px #ec55182b;background:linear-gradient(108deg,#ffab78,#ff794a 52%,#ff6547);color:#fff}
#road{padding:12px 0 17px;display:grid;gap:1px}
.task{display:flex;align-items:center;gap:13px;padding:9px 3px;border-bottom:1px solid var(--line);min-height:49px}
.task:last-child{border:0}
.task svg{width:23px;height:23px;flex-shrink:0}
.task span{font-size:.92rem;color:#bbb9bc;margin-left:auto;text-align:right}
.task strong{white-space:nowrap;font-weight:600}
#test .hint{font-size:.86rem;text-align:center;margin:11px auto 0}
#test #error{color:#ffb2b9;margin:10px 0;text-align:center}
#live{text-align:center}
#progress{display:flex;gap:6px;margin:12px 0 26px}
#progress i{flex:1;height:5px;border-radius:5px;background:linear-gradient(90deg,var(--ice) var(--done,0%),#ffffff21 var(--done,0%))}
#liveTag{color:var(--ice);font-weight:600}
#test #cue{font-size:clamp(2rem,9vw,3rem);margin:13px auto 8px}
#test #subcue{min-height:3em;color:#fff6ec}
.pills{justify-content:center;gap:7px;margin:12px auto 20px;min-height:53px}
.pills span{background:#ffffff0c;color:#bdbabd;border-radius:14px;padding:10px 14px;font-size:1.18rem;font-weight:bold}
.pills .active{background:var(--ice);color:#29180a}
#test #next{min-height:48px;font-size:.94rem}
#meter{display:flex;gap:4px;justify-content:center;align-items:center;margin:6px 0 16px}
#meter i{width:11px;height:6px;border-radius:3px;background:#ffffff20}
#meter i.hot{background:var(--ice)}
#abort{padding:10px 24px;color:#ffccd8;margin-top:15px}
#test.running #ringWrap{height:clamp(136px,24svh,240px)}
#score{padding:0;margin:0;background:none;border:none}
#score .lead{padding:17px 18px;background:linear-gradient(125deg,#4d2416,#211b19);border:1px solid #ff906d55;border-radius:20px;margin:14px 0}
#score .lead strong{color:var(--ice);font-size:.95rem}
#score .lead p{color:#fff;margin-top:6px}
#score audio{width:100%;margin:12px 0 4px;height:44px}
#score .save{color:var(--ice);text-decoration:none;font-size:.9rem;white-space:nowrap}
#score article,#review article{border-top:1px solid var(--line);padding:13px 0}
#score article p{font-size:.94rem;color:#d7d3d0;margin-top:5px}
#score article span{font-weight:590}
#score article strong{font-weight:600;color:#ffbd9c;font-size:.93rem;text-align:right}
#score article .dim{color:#bbb8b6}
#score .play,#review .play{color:#ffbb98;background:#ffffff0d;font-size:.88rem;min-width:74px;white-space:nowrap;flex-shrink:0;padding:5px 9px}
#score details,#review{margin:6px 0 14px}
summary{color:#ffd5bc;padding:13px 0;cursor:pointer}
#score .tip,#test .tip{font-size:.85rem;color:#bbb8b7;margin:12px 0}
#teacher header button{float:none}
#teacher #deck .row label{background:#383536}
#review{padding:0 12px;background:#222224;border-radius:15px}
.reviewRow{gap:6px;margin-top:9px}
.reviewRow button{flex:1;padding:6px}
.reviewRow button[aria-pressed=true]{background:#ff8457;color:#2d140d}
#review p{font-size:.93rem;color:#ddd8d6}
#teacher button:disabled{pointer-events:none}
@media(max-width:365px){.page{padding-inline:12px}.task{gap:8px}.task span{font-size:.85rem}.pills span{padding:9px 12px}}
@media(max-height:700px){#ringWrap{height:138px}.task{padding-block:6px;min-height:39px}#top{margin-bottom:5px}#intro{padding-top:4px}#progress{margin-bottom:10px}#road{padding-block:5px 10px}}

#back{min-height:44px;color:inherit;text-decoration:none}
#back:focus-visible{outline:2px solid var(--ice)}
@media(max-height:820px){#ringWrap{height:clamp(138px,21svh,170px)}.task{min-height:43px;padding-block:6px}#road{padding:5px 0 10px}#top{margin-bottom:4px}#intro{padding-top:4px}}#test #intro h1{font-weight:740;letter-spacing:-.035em}
#test #intro p{font-size:15px}
#test:not(.running) #ringWrap{height:clamp(128px,23svh,206px)}
#test #road{background:linear-gradient(135deg,#ffffff0c,#ffffff08);border:1px solid #ffffff18;padding:2px 14px;border-radius:21px;margin:3px auto 18px}
#road .task{font-size:15px;gap:10px;min-height:47px;padding:9px 0}
#road .task span{font-size:14px}
#road .task svg{width:21px}
#test .start,#score .start{background:linear-gradient(110deg,#ffab6f,#ff774b 70%,#ff6846);min-height:54px}
#test .hint{font-size:13px}
#score article strong{font-size:14px;overflow-wrap:anywhere}
#score article .between>span{flex-shrink:0}
@media(max-height:760px){
 #test:not(.running) #ringWrap{height:clamp(120px,20svh,145px)}
 #road .task{min-height:41px;padding-block:6px}
 #test #road{margin-bottom:12px}
}
@media(max-width:366px){
 #test #road{padding-inline:10px}#road .task{font-size:14px;gap:6px}
 #road .task span{font-size:12px}
 #test #intro p{font-size:14px}
}

#test .start,#score .start,.start{border-radius:50px;color:#211108;box-shadow:none}
#test #road{border-radius:16px;background:#1c1c1f}
#top .logo{font-weight:800;letter-spacing:-.7px}
#ringWrap .dial{font-variant-numeric:tabular-nums}
</style><div class="page">
<div id="top"><a id="back" href="./?v=150#diag" aria-label="返回 VocoFix 声音分析" class="logo"><svg aria-hidden="true" style="width:18px;height:24px" viewBox="0 0 18 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"><path d="M13 4 5 12l8 8"/></svg><svg viewBox="0 0 42 42" aria-hidden="true"><defs><linearGradient id="vfC30Bg" x1="0" y1="0" x2="0.4" y2="1"><stop stop-color="#242326"/><stop offset="0.58" stop-color="#131315"/><stop offset="1" stop-color="#0b0b0d"/></linearGradient><radialGradient id="vfC30Glow" cx="53%" cy="61%" r="51%"><stop stop-color="#ff5b30" stop-opacity=".16"/><stop offset="1" stop-color="#ff5b30" stop-opacity="0"/></radialGradient></defs><rect width="42" height="42" rx="10" fill="url(#vfC30Bg)"/><rect width="42" height="42" rx="10" fill="url(#vfC30Glow)"/><rect x="0.5" y="0.5" width="41" height="41" rx="9.5" fill="none" stroke="#ffffff" stroke-opacity=".14" stroke-width="1"/><g fill="none" stroke-linecap="round" stroke-width="4" transform="translate(8.61 4) skewX(-12)"><path stroke="#ffb770" d="M4 15v6"/><path stroke="#ff8543" d="M10 9v17"/><path stroke="#ff5b30" d="M16 4v26"/><path stroke="#ff6550" d="M22 8v16"/><path stroke="#ff9272" d="M28 13v6"/></g></svg>VocoFix</a>
<span class="privacy">本机分析</span></div>
<main id="test">
<div id="intro"><h1>60 秒声音检测</h1><p>跟着提示唱五小段，结束自动出报告</p></div>
<div id="live" hidden><div id="progress"><i></i><i></i><i></i><i></i><i></i></div><div id="liveTag"></div>
<div aria-live="polite" aria-atomic="true"><h1 id="cue"></h1><p id="subcue"></p></div></div>
<div id="ringWrap"><canvas id="surface" aria-hidden="true"></canvas><div class="dial">
<svg viewBox="0 0 120 120" aria-hidden="true"><defs><linearGradient id="paint"><stop stop-color="#ffab7d"/><stop offset=".55" stop-color="#ff7043"/><stop offset="1" stop-color="#ffbd84"/></linearGradient></defs><circle r="58" cx="60" cy="60" fill="none" stroke="#ffffff15" stroke-width="2"/><circle r="58" cx="60" cy="60" fill="none" stroke="url(#paint)" stroke-width="2.5" pathLength="100" id="arc" stroke-linecap="round" stroke-dasharray="100 100"/></svg><div><span id="count">60</span><span id="unit">秒</span></div></div></div>
<div id="ready">
<div id="road"></div>
<button class="start" id="start"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 11a7 7 0 0 0 14 0m-7 7v4"/></svg><span id="startLabel">开始检测</span></button>
<p class="hint">建议戴耳机，保持麦距。录音仅在本机分析。</p>
</div>
<div id="during" hidden style="text-align:center"><div id="meter" aria-label="麦克风音量"></div><div class="pills" id="beats"></div><p id="next"></p><button id="abort">取消检测</button></div>
<p id="error" role="alert"></p>
</main>
<section id="score" hidden>
<div class="between"><h1>本次声音报告</h1><a class="save" id="wav" download>保存录音</a></div>
<div class="lead"><strong id="priority"></strong><p id="advice"></p></div>
<div id="summaryCards"></div>
<details id="detailPanel"><summary>更多观察 · 稳定性、起音、颤音等</summary><div id="moreCards"></div></details>
<audio id="listen" controls playsinline></audio>
<p id="compare" hidden></p>
<p class="tip">结果供练习参考。手机录音不能直接测出喉位或气息支撑。</p>

<button id="again" class="start">再测一次</button>
</section>

</div>`;
 const scrollTop=()=>{(dialog||window).scrollTo(0,0)};
 if(dialog){
   root.getElementById('back').onclick=e=>{e.preventDefault();dialog.close()};
   dialog.addEventListener('close',()=>{cancelCheck();$('listen').pause()});
 }
const Y = { detectPitchYIN };
const C = { scanRecording };
const V=(()=>{// Exploratory listening cues, not physiological measurements. Input: 40 ms frames.
// Thresholds are engineering defaults for testing, not population norms.
function vocalCues(frames) {
  const med = xs => {const a=xs.slice().sort((a,b)=>a-b);return a[Math.floor(a.length/2)]};
  const valid = p => p.midi>0 && p.rms>0 && p.clarity>=.8;
  const level = p => 20*Math.log10(p.rms);
  const marker = t => ({timestampSec: Math.max(0,t-.35),timestamp:t.toFixed(1)+'s'});
  const out = {hold:null,tone:null,glide:null};
  // Seek the longest continuous near-unison window, allowing vibrato.
  let best=[], start=0;
  for(let i=0;i<frames.length;i++){
    if(!valid(frames[i])){start=i+1;continue}
    if(i && frames[i].t-frames[i-1].t>.065)start=i;
    while(start<i){
      const m=frames.slice(start,i+1).map(p=>p.midi);
      if(Math.max(...m)-Math.min(...m)<=1.6)break;
      start++;
    }
    if(i-start+1>best.length)best=frames.slice(start,i+1);
  }
  if(best.length>=50){
    const core=best.slice(4,-4), sorted=core.map(level).sort((a,b)=>a-b);
    const q=n=>sorted[Math.floor(n*sorted.length)];
    const head=core.slice(0,10),tail=core.slice(-10);
    const delta=med(tail.map(level))-med(head.map(level));
    out.hold={...marker(best[0].t),seconds:(best.length*.04).toFixed(1),
      spread:+(q(.9)-q(.1)).toFixed(1),delta:+delta.toFixed(1)};
    // Compare high/low band ratio only at similar pitches and levels, away from clipping of the feature.
    const usable=p=>Number.isFinite(p.harshDb)&&p.harshDb>-35.9&&p.harshDb<11.9;
    if([...head,...tail].every(usable) && Math.abs(delta)<3 &&
      Math.abs(med(head.map(p=>p.midi))-med(tail.map(p=>p.midi)))<.35){
      const d=med(tail.map(p=>p.harshDb))-med(head.map(p=>p.harshDb));
      out.tone={...marker(tail[0].t),delta:+d.toFixed(1)};
    }
  }
  // Require moving pitch on BOTH sides, to exclude two sustained notes and ordinary leaps.
  function slope(a){
    if(a.length!==9||!a.every(valid))return 0;
    const diff=a.slice(1).map((p,i)=>p.midi-a[i].midi);
    const d=a[8].midi-a[0].midi;
    return Math.abs(d)>=.7 && diff.every(x=>Math.abs(x)<.8) &&
      diff.filter(x=>x*d>0).length>=6 ? Math.sign(d):0;
  }
  for(let i=9;i+9<=frames.length;i++){
    const a=frames.slice(i-9,i),direction=slope(a);
    if(!direction)continue;
    let j=i;
    while(j<frames.length&&!valid(frames[j]))j++;
    if(j-i>5)continue;
    const b=frames.slice(j,j+9);
    if(slope(b)!==direction || (b[8].midi-a[0].midi)*direction<2.5)continue;
    const step=(b[0].midi-a[8].midi)*direction;
    if(step<-.5||step>6)continue;
    const drop=med(a.slice(-4).map(level))-med(b.slice(0,4).map(level));
    const kind=j-i>=2?'gap':step>=1.5?'step':drop>=6?'drop':'smooth';
    if(!out.glide||kind!=='smooth')out.glide={...marker(frames[i].t),kind,
      gapMs:(j-i)*40,step:+step.toFixed(1),drop:+drop.toFixed(1)};
    if(kind!=='smooth')break;
  }
  return out;
}

return {vocalCues}})();
const {vocalCues}=V,elVF=id=>root.getElementById(id),trVF=z=>z;

// Windows are on the same PCM clock as the prompts. Thresholds are practice cues, not norms.
// All times use the recording's PCM clock. The teacher can still import older takes.
const PLAN={
 seconds:60, step:12, hold:[2,10], beats:[13,19],
 slides:[[25,30],[31,36]], hums:[37,43], vowels:50, vowelSeconds:2
};
const LEGACY_PLAN={
 seconds:30, step:6, hold:[2,6], beats:[7],
 slides:[[13,18]], hums:[19], vowels:25, vowelSeconds:1
};
function takePlan(name,duration){
 const take=/^VocoFix-(30|60)s-.*[.]wav$/i.exec(name);
 if(!take||Math.abs(duration-Number(take[1]))>=.2)return null;
 return take[1]==='60'?PLAN:LEGACY_PLAN;
}
function clipBounds(at,plan=PLAN){
 const base=Math.floor(at/plan.step)*plan.step;
 const end=base+plan.step;
 return [Math.max(base,at-.55),Math.min(end,at+Math.min(plan.step,10))];
}
function assess(frames,plan=PLAN){
 const ordered=xs=>xs.slice().sort((a,b)=>a-b);
 const pct=(xs,p)=>ordered(xs)[Math.floor((xs.length-1)*p)];
 const med=xs=>pct(xs,.5);
 const spread=xs=>pct(xs,.9)-pct(xs,.1);
 const valid=f=>f.midi>=32&&f.midi<=88&&f.clarity>=.8&&f.rms>.0015;
 const windowAt=(a,b)=>frames.filter(f=>f.t>=a&&f.t<b);
 const voiced=(a,b)=>windowAt(a,b).filter(valid);
 const midi=f=>f.midi,db=f=>20*Math.log10(f.rms);
 const cards=[],extra=[];
 function add(tag,value,tip,at,flag=false,more=false,features=[]){
   (more?extra:cards).push({tag,value,tip,at,flag,features});
 }
 function missing(tag,tip,more=false){add(tag,'片段不足',tip,null,false,more)}
 function groups(list,gate,min=3){
   let parts=[],last;
   for(const f of list)if(gate(f)){
     if(!last||f.t-last.t>.09)parts.push([]);
     parts.at(-1).push(f);last=f;
   }
   return parts.filter(g=>g.length>=min);
 }
 const targetHold=plan.hold[1]-plan.hold[0];
 const sustained=groups(windowAt(plan.hold[0]-.3,plan.hold[1]-.02),valid).sort((a,b)=>b.length-a.length)[0]||[];
 const metrics={};
 if(sustained.length>=20){
   const mid=sustained.slice(3,-3), pitches=mid.map(midi),m=med(pitches);
   const goal=57+12*Math.round((m-57)/12),cents=Math.round(100*(m-goal));
   const width=Math.round(100*spread(pitches)),loud=mid.map(db),range=+spread(loud).toFixed(1);
   const dur=+(sustained.length*.04).toFixed(1);
   const delta=+(med(loud.slice(-6))-med(loud.slice(0,6))).toFixed(1);
   const at=sustained[0].t;
   metrics.pitch=Math.abs(cents);metrics.hold=dur;metrics.width=width;
   const hnrVals = mid.map(f=>f.hnrDb).filter(Number.isFinite);
   const h1h2Vals = mid.map(f=>f.h1h2Db).filter(Number.isFinite);
   const medHnr = hnrVals.length ? +med(hnrVals).toFixed(1) : null;
   const medH1H2 = h1h2Vals.length ? +med(h1h2Vals).toFixed(1) : null;
   const breathy = (medHnr !== null && medHnr < 14.0) || (medH1H2 !== null && medH1H2 > 8.0);
   add('音准',cents===0?'贴合参考音':(cents>0?'偏高 ':'偏低 ')+Math.abs(cents)+' 音分',
     Math.abs(cents)>25?'第一段对照 A 音，允许八度。先哼准，再把「啊」唱'+(cents>0?'低':'高')+'一点。':'长音中段接近参考 A 音，允许八度。试着从起音就对准。',at,Math.abs(cents)>25,false,[cents/50,width/100]);
   add('气息 · 长音',breathy ? `气声偏多 · HNR ${medHnr ?? '—'} dB` : dur.toFixed(1)+' 秒 · 波动 '+range+' dB',
     breathy
       ? `长音里气声可能偏多（HNR ${medHnr ?? '—'} dB${medH1H2 != null ? `，H1-H2 ${medH1H2 > 0 ? '+' : ''}${medH1H2} dB` : ''}）。先轻哼「嗯」找声带闭合感，用平稳细气流带出声音。`
       : '尾段比开头'+(delta===0?'音量相近':(delta>0?'强 ':'弱 ')+Math.abs(delta)+' dB')+'。'+(dur<targetHold*.75?'轻吸气后，试着平稳唱满 '+targetHold+' 秒。':range>=6?'保持麦距，试着把开头和结尾唱得一样响。':'长音音量比较稳定，下一次也尽量唱匀。'),at,breathy||dur<targetHold*.75||range>=6,false,[dur/targetHold,range/6,delta/6]);
   add('声音稳定性','音高跨度 '+width+' 音分',width>55?'中间八成的音高变化较大。先唱直声，再比较颤音。':'取中间八成音高的跨度，数值越小，直声越稳。',at,width>55,true,[width/60,range/6]);
   let hz=null;
   if(mid.length>=45&&width>12&&width<180){
     const x=pitches.map((v,i)=>v-pitches.slice(Math.max(0,i-3),i+4).reduce((a,b)=>a+b,0)/Math.min(i+4,7,pitches.length-i+3));
     let peak=0,bin=0;
     for(let k=35;k<=80;k++){
       let cos=0,sin=0,q=0;
       x.forEach((v,i)=>{const a=2*Math.PI*k/10*mid[i].t;cos+=v*Math.cos(a);sin+=v*Math.sin(a);q+=v*v});
       let ratio=2*(cos*cos+sin*sin)/(x.length*q);
       if(ratio>peak){peak=ratio;bin=k}
     }
     if(peak>.54)hz=bin/10;
   }
   add('颤音',mid.length<45?'需更长的直声':hz?'约 '+hz.toFixed(1)+' 次 / 秒':'未见明显周期','只观察长音里的周期性音高波动。直声不扣分。',at,false,true);
 }else{
   missing('音准','听完参考音，用「啊」唱一个清楚的长音。');
   missing('气息 · 长音','第一段请保持麦距，连唱 '+targetHold+' 秒。');
   missing('声音稳定性','需要连续、清晰的长音。',true);
   missing('颤音','需要更长的连续音高。',true);
 }
 // Score within each five-note phrase. The planned breath is not a late beat.
 const phrases=plan.beats.map(start=>{
   const short=windowAt(start-.2,start+4.98);
   const cutoff=Math.max(.002,(pct(short.map(f=>f.rms),.9)||0)*.15);
   return groups(short,f=>valid(f)&&f.rms>=cutoff).filter(g=>g.length<=21);
 });
 const attacks=phrases.flat(),expected=plan.beats.length*5;
 const intervals=phrases.flatMap(gs=>gs.slice(1).map((g,i)=>Math.abs(g[0].t-gs[i][0].t-1)));
 if(intervals.length>=2&&phrases.every(gs=>gs.length<=6)){
   const err=Math.round(1000*intervals.reduce((a,b)=>a+b,0)/intervals.length);
   metrics.beat=err;
   const incomplete=phrases.some(gs=>gs.length!==5);
   add('节奏',attacks.length+' 个短音 · '+err+' ms','组内起音与 1 秒间隔的平均差。'+(incomplete?'每组唱 5 个短音，音与音分开。':err>120?'跟着亮点，每拍唱一次。':'继续保持每秒一拍。'),attacks[0][0].t,err>120||incomplete,false,[attacks.length/expected,err/150]);
   const jumps=attacks.map(g=>Math.abs(g[0].midi-med(g.map(midi)))*100);
   const big=jumps.filter(x=>x>50).length;
   add('起音',big+' 次音头偏移','比较起音和同一短音的中间音高。偏差超过半音时，先哼一下再起音。',attacks[jumps.indexOf(Math.max(...jumps))][0].t,big>=2,true,[big/attacks.length]);
 }else{
   missing('节奏','看亮点，每组分开唱 5 个短「啊」。');
   missing('起音','短音没有清楚分开，暂不判断。',true);
 }
 const slides=plan.slides.map(([a,b],i)=>{
   const sweep=windowAt(a-.1,b-.03),gv=sweep.filter(valid);
   const span=gv.length?spread(gv.map(midi)):0;
   if(gv.length<32||span<2.5)return null;
   const glide=vocalCues(sweep).glide;
   const notes = i ? gv.slice().reverse() : gv;
   const lowPart = notes.slice(0, Math.max(6, Math.floor(gv.length * 0.35)));
   const highPart = notes.slice(Math.floor(gv.length * 0.65));
   const lowH1H2 = lowPart.map(f=>f.h1h2Db).filter(Number.isFinite);
   const highH1H2 = highPart.map(f=>f.h1h2Db).filter(Number.isFinite);
   const h1h2Flip = lowH1H2.length && highH1H2.length ? +(med(highH1H2) - med(lowH1H2)).toFixed(1) : 0;
   const lowF2 = lowPart.map(f=>f.f2).filter(Number.isFinite);
   const highF2 = highPart.map(f=>f.f2).filter(Number.isFinite);
   const f2Rise = lowF2.length && highF2.length ? Math.round(med(highF2) - med(lowF2)) : 0;
   const highHarsh = highPart.map(f=>f.harshDb).filter(Number.isFinite);
   const highFocus = highPart.map(f=>f.sfFocusDb).filter(Number.isFinite);
   const medHighHarsh = highHarsh.length ? +med(highHarsh).toFixed(1) : -24;
   const medHighFocus = highFocus.length ? +med(highFocus).toFixed(1) : 3;
   const healthyRing = medHighFocus >= 2.2 && (med(highPart.map(f=>f.hnrDb).filter(Number.isFinite)) || 16) >= 14.5;
   const larynxTight = !healthyRing && (f2Rise > 280 || medHighHarsh > -13.5);

   const event=glide&&glide.kind!=='smooth';
   const flipEvent = !event && h1h2Flip >= 5.0;
   const info=event
     ? ({step:'音高突变 '+glide.step+' 半音',gap:'音高中断 '+glide.gapMs+' ms',drop:'音量突降 '+glide.drop+' dB'})[glide.kind]
     : flipEvent
       ? `声区翻薄 · H1-H2 +${h1h2Flip} dB`
       : '衔接平滑 · 跨度 '+span.toFixed(1)+' 半音';
   return {label:i?'下行':'上行',index:i,info,flag:!!(event||flipEvent),at:event?glide.timestampSec+.35:gv[Math.floor(gv.length*.6)].t,
     features:[span/12,(glide?.gapMs||0)/160,(glide?.step||0)/2,(glide?.drop||0)/6],
     highAt:highPart[0].t,larynxTight,healthyRing,f2Rise};
 }).filter(Boolean);
 const focus=slides.find(g=>g.flag)||slides[0];
 if(focus){
   add('换声 · 滑音',focus.label+' · '+focus.info,focus.flag?'回听'+focus.label+'时声音是否突然变虚或断开。收轻音量，用「呜」平稳滑过。':slides.length<plan.slides.length?'只识别到一组滑音。听提示，先上滑，换气后再下滑。':'回听滑音的衔接，试着让音量也保持平稳。',focus.at,focus.flag,false,focus.features);
 }else missing('换声 · 滑音','用「呜」从舒服的低音慢慢滑高，不需要冲到极限。');
 const rising=slides.find(g=>g.index===0);
 if(rising){
   const {larynxTight,f2Rise,healthyRing}=rising;
   add('喉位 · 上行稳定度',larynxTight?'高音可能偏紧'+(f2Rise>220?' · F2 +'+f2Rise+' Hz':''):healthyRing?'高音较明亮':'音色变化较小',
     larynxTight?'上行音色变化较大，轻声滑过同一段，留意是否有挤压感。':'回听高音是否放松。录音中的音色只能提供线索，不能直接确定喉位。',rising.highAt,larynxTight,false);
 }else missing('喉位 · 上行稳定度','请用同一个元音从低往高滑唱，再比较音色。');
 const pairs=plan.hums.map(t=>{
   const hum=voiced(t+.15,t+1.92),open=voiced(t+2.22,t+4.85);
   if(hum.length<12||open.length<12)return null;
   const diff=med(open.map(midi))-med(hum.map(midi));
   const center=g=>med(g.map(f=>f.centroidHz).filter(v=>v>0));
   const sfMed=g=>{const xs=g.map(f=>f.singersFormantDb).filter(Number.isFinite);return xs.length?+med(xs).toFixed(1):null};
   const focusMed=g=>{const xs=g.map(f=>f.sfFocusDb).filter(Number.isFinite);return xs.length?+med(xs).toFixed(1):null};
   const shift=Math.round(center(open)-center(hum));
   const openSf=sfMed(open), openFocus=focusMed(open);
   const matched=Math.abs(diff)<.6&&Number.isFinite(shift);
   const resDropped = matched && ((openSf !== null && openSf < -25.5) || shift < -120);
   const resSpread = matched && (openFocus !== null && openFocus < 1.2 && shift > 450);
   const resLabel = !matched ? '需同音复唱'
     : resDropped ? `开口偏暗 · 3 kHz ${openSf ?? '—'} dB`
     : resSpread ? '开口偏扁发散'
     : `开口较连贯 · 3 kHz ${openSf ?? '—'} dB`;
   const resTip = !matched
     ? '开口时保持原来的音高，再听音色有没有明显改变。'
     : resDropped
       ? '从「嗯」转「啊」时，音色有变暗的迹象。保持声音位置挂在鼻梁上再轻轻张嘴。'
       : resSpread
         ? '张口后声音横向变扁发刺。下巴自然向下松开，保持竖向腔体空间。'
         : '从哼鸣到开口的音色过渡较连贯。再试一次，保持同样的音高。';
   return {at:t+1.95,resLabel,resTip,matched,flag:resDropped||resSpread,features:[diff,Number.isFinite(shift)?shift/800:0]};
 }).filter(Boolean);
 const pair=pairs.find(p=>p.flag)||pairs.find(p=>p.matched)||pairs[0];
 if(pair)add('共鸣 · 嗯转啊',pair.resLabel,pair.resTip,pair.at,!pair.matched||pair.flag,false,pair.features);
 else missing('共鸣 · 嗯转啊','在同一个音上先哼「嗯」，再慢慢张口唱「啊」。');
 const windows=Array.from({length:5},(_,i)=>{
   const t=plan.vowels+i*plan.vowelSeconds;
   return voiced(t+.14,t+plan.vowelSeconds-.1);
 });
 const activeVowels = windows.filter(group=>group.length>=7);
 const n=activeVowels.length;
 if(n){
   const vowelSf = activeVowels.map(g=>{const xs=g.map(f=>f.singersFormantDb).filter(Number.isFinite);return xs.length?med(xs):null}).filter(Number.isFinite);
   const sfSpread = vowelSf.length>=3 ? +(Math.max(...vowelSf)-Math.min(...vowelSf)).toFixed(1) : null;
   add('咬字与元音统一', n+' / 5 段'+(sfSpread!=null?` · 共鸣差 ${sfSpread} dB`:''), sfSpread!=null&&sfSpread>9?'不同元音之间明暗落差较大，唱 e/i 别挤扁、唱 o/u 别闷回喉咙，保持统一共鸣管道。':(n<5?'有些元音未识别到，跟随亮起的元音，每个唱两秒。':'五段都有声音。回听元音切换时音色是否一致。'),plan.vowels,sfSpread!=null&&sfSpread>9,true);
 } else missing('咬字与元音统一','跟着五个元音依次唱，避免伴奏干扰。',true);
 const main=cards.find(c=>c.flag);
 const sections=[cards[0],cards[2],cards[3],cards[5],extra.at(-1)];
 const count=sections.filter(c=>c.at!=null).length;
 return {seconds:plan.seconds,cards,extra,metrics,headline:main?'先练'+main.tag:count<5?'已测到 '+count+' / 5 段':'五段已完成',
   advice:main?main.tip:count===0?'没有捕捉到足够清晰的人声。检查麦克风，戴耳机再试一次。':count<5?sections.find(c=>c.at==null).tip:'回听你最想改善的一段，换成歌词再试一次。'};
}
const $=id=>root.getElementById(id);
const tasks=[
 ['听音模唱','听完唱「啊」约 8 秒','#ffb28a','M4 12h3l3-8 4 16 3-8h3','先听参考音','先听，可高或低一个八度','啊——','跟着参考音平稳唱，气不够就停'],
 ['跟拍短音','每拍唱「啊」，共两组','#ff7f52','M4 10v4m5-9v14m6-12v10m5-7v4','换气','每亮一格，唱一个短「啊」','啊 · 啊 · 啊 · 啊 · 啊','一秒一拍，短音之间留空'],
 ['上下滑音','用「呜」先上滑，再下滑','#ffc461','M3 18c10 0 7-12 18-12M16 3l5 3-3 5','换气','从舒服的低音开始','呜 ↗','慢慢滑高，保持连贯，不用冲高音'],
 ['哼鸣开口','「嗯」转「啊」，共两组','#ffa090','M3 12q4-11 9 0t9 0M3 16q4-11 9 0t9 0','换气','先闭口哼，再张口唱','嗯——','闭口轻哼，保持音高'],
 ['连唱元音','a　e　i　o　u','#ffb67b','M4 17V7m4 13V4m4 13V7m4 8V9m4 5v-4','换气','跟着亮起的元音唱','a','每个元音两秒，保持同一个音高']
];
$('road').innerHTML=tasks.map(([name,line,color,d])=>'<div class="task"><svg aria-hidden="true" viewBox="0 0 24 24" stroke="'+color+'" fill="none" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="'+d+'"/></svg><strong>'+name+'</strong><span>'+line+'</span></div>').join('');
$('meter').innerHTML='<i></i>'.repeat(14);
let lastCue='',volume=0;
function promptAt(t){
 const i=Math.min(tasks.length-1,Math.floor(t/PLAN.step)),task=tasks[i];
 const round=t-i*PLAN.step>=6?1:0;
 let prep=false,n=-1,pills=[],title=task[6],sub=task[7],repeat='';
 if(i===0){
   prep=t<PLAN.hold[0];
   if(t>=PLAN.hold[1]){title='放松';sub='停下来，准备跟拍短音'}
 }else if(i===1){
   n=Math.floor(t-PLAN.beats[round]);prep=n<0;
   pills=['1','2','3','4','5'];
 }else if(i===2){
   prep=t<PLAN.slides[round][0];
   if(round){
     title='呜 ↘';sub='从舒服的高音，慢慢滑回低音';
   }
 }else if(i===3){
   const elapsed=t-PLAN.hums[round];prep=elapsed<0;
   if(elapsed>=2){title='啊——';sub='慢慢张口，音高不变'}
 }else{
   n=Math.min(4,Math.floor((t-PLAN.vowels)/PLAN.vowelSeconds));prep=n<0;
   pills=['a','e','i','o','u'];title=pills[n];
 }
 if(prep){
   title=task[4];sub=task[5];
   if(i===2&&round)sub='准备从高往低滑';
 }
 if(i>=1&&i<=3)repeat=' · 第 '+(round+1)+' 组';
 const next=i===4?'唱完自动生成报告':repeat&&!round?
   (i===2?'接下来 · 换气后向下滑':'接下来 · 换气后再唱一组'):'接下来 · '+tasks[i+1][1];
 return {i,prep,title,sub,pills,n,repeat,next};
}
function draw(t=0){
 const canvas=$('surface'),w=canvas.clientWidth,h=canvas.clientHeight;
 if(!w||!h)return;
 const dpr=Math.min(2,window.devicePixelRatio||1);
 if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr)}
 const g=canvas.getContext('2d');g.setTransform(dpr,0,0,dpr,0,0);g.clearRect(0,0,w,h);
 const grad=g.createLinearGradient(0,0,w,0);
 ['#ff9b61','#ff7b49','#ee5d3a','#ffd59e'].forEach((c,i)=>grad.addColorStop(i/3,c));
 g.strokeStyle=grad;g.lineWidth=1.1;
 for(let i=0;i<21;i++){
  g.globalAlpha=.18+.5*(1-Math.abs(i-10)/11);g.beginPath();
  for(let x=0;x<=w;x+=2){
    const p=x/w,f=Math.sin(p*Math.PI);
    const y=h*.5+f*h*(.3+volume*.15)*(Math.sin(11*p+i*.17+t*2)*.7+Math.sin(19*p-i*.15-t)*.38);
    g.lineTo(x,y)
  }g.stroke()
 }
}
function guide(t){
 const {i,prep,title,sub,pills,n,repeat,next}=promptAt(t);
 $('count').textContent=Math.ceil(PLAN.seconds-t);$('unit').textContent='秒后完成';
 $('arc').setAttribute('stroke-dasharray',((PLAN.seconds-t)*100/PLAN.seconds)+' 100');
 Array.from($('progress').children).forEach((e,j)=>e.style.setProperty('--done',Math.min(100,Math.max(0,(t/PLAN.step-j)*100))+'%'));
 const k=[i,title,n,repeat].join();
 if(k!==lastCue){
  lastCue=k;$('liveTag').textContent=(i+1)+' / 5　'+tasks[i][0]+repeat;
  if($('cue').textContent!==title)$('cue').textContent=title;
  $('cue').style.color=prep?'#ffce98':tasks[i][2];$('subcue').textContent=sub;
  $('next').textContent=next;
  $('beats').innerHTML=pills.map((v,j)=>'<span class="'+(!prep&&j===n?'active':'')+'">'+v+'</span>').join('');
 }
 Array.from($('meter').children).forEach((el,j)=>el.classList.toggle('hot',j<volume*14));draw(t);
}
let previous=null,activeURL='',audioFile,clipUntil=0;
let reportPlan=PLAN;
function preview(at){
 try{if(navigator.audioSession)navigator.audioSession.type='playback'}catch{}
 const p=$('listen');p.pause();const [a,b]=clipBounds(at,reportPlan);p.currentTime=a;clipUntil=b;
 p.play().catch(()=>{clipUntil=0});
}
$('listen').ontimeupdate=()=>{if(clipUntil&&$('listen').currentTime>=clipUntil){clipUntil=0;$('listen').pause()}};
$('listen').addEventListener('pointerdown',()=>clipUntil=0);
$('listen').addEventListener('seeking',()=>{if(clipUntil&&$('listen').currentTime<clipUntil-reportPlan.step-.55)clipUntil=0});
function button(text,fn,cls=''){
 const b=document.createElement('button');b.className=cls;b.textContent=text;b.onclick=fn;return b
}
function renderTest(r,file){
 const plan=r.seconds===30?LEGACY_PLAN:PLAN;
 if(reportPlan!==plan)previous=null;
 reportPlan=plan;
 $('test').hidden=true;$('score').hidden=false;$('detailPanel').open=false;
 $('priority').textContent=r.headline;$('advice').textContent=r.advice;
 clipUntil=0;if(activeURL)URL.revokeObjectURL(activeURL);
 audioFile=file;activeURL=URL.createObjectURL(file);$('wav').href=$('listen').src=activeURL;$('wav').download=file.name;
 for(const [id,items] of [['summaryCards',r.cards],['moreCards',r.extra]]){
   const panel=$(id);panel.replaceChildren();
   for(const c of items){
     const el=document.createElement('article');
     const text=c.tip===r.advice?(c.at==null?'这段没有足够的清晰人声。':({'音准':'按长音中段的音高与参考音比较。','气息 · 长音':'波动取长音中间八成音量的范围。','节奏':'与每秒一拍的间隔比较。','换声 · 滑音':'滑音出现变化，需结合听感判断。','共鸣 · 嗯转啊':'两段音高不一致，无法直接比较音色。'})[c.tag]||c.tip):c.tip;
     el.innerHTML='<div class="between"><span>'+c.tag+'</span><strong class="'+(c.at==null?'dim':'')+'">'+c.value+'</strong></div><div class="between"><p>'+text+'</p></div>';
     if(c.at!=null)el.lastChild.append(button('▶ '+c.at.toFixed(1)+'s',()=>preview(c.at),'play'));
     panel.append(el);
   }
 }
 const comparisons=[['pitch','音准偏差','音分'],['hold','长音','秒'],['beat','节拍间隔偏差','ms']]
 .filter(([k])=>previous?.[k]!=null&&r.metrics[k]!=null).map(([k,n,u])=>n+' '+previous[k]+' → '+r.metrics[k]+' '+u);
 $('compare').hidden=!comparisons.length;$('compare').textContent='上次与本次 · '+comparisons.join('，');
 if(Object.keys(r.metrics).length)previous=r.metrics;
 if(typeof reviewCards==='function')reviewCards(r,file);
 scrollTop();
}
function ready(){
 $('listen').pause();$('score').hidden=true;$('test').hidden=false;
 $('intro').hidden=$('ready').hidden=false;$('live').hidden=$('during').hidden=true;
 $('test').classList.remove('running');$('start').disabled=false;$('startLabel').textContent='开始检测';
 $('count').textContent=PLAN.seconds;$('unit').textContent='秒';$('arc').setAttribute('stroke-dasharray','100 100');
 if($('mode'))$('mode').hidden=false;
 lastCue='';volume=0;draw();scrollTop();
}
$('again').onclick=()=>{ready();$('start').focus({preventScroll:true})};
window.addEventListener('resize',()=>draw());draw();
function toWav(x,sr){
 const buf=new ArrayBuffer(44+x.length*2),d=new DataView(buf);
 const word=(at,s)=>Array.from(s).forEach((l,i)=>d.setUint8(at+i,l.charCodeAt(0)));
 word(0,'RIFF');word(8,'WAVEfmt ');word(36,'data');
 [[4,36+x.length*2],[16,16],[24,sr],[28,2*sr],[40,2*x.length]].forEach(([i,v])=>d.setUint32(i,v,true));
 [[20,1],[22,1],[32,2],[34,16]].forEach(([i,v])=>d.setUint16(i,v,true));
 for(let i=0;i<x.length;i++)d.setInt16(44+2*i,Math.max(-1,Math.min(x[i],1))*32767,true);
 return new File([buf],'VocoFix-'+PLAN.seconds+'s-'+Date.now()+'.wav',{type:'audio/wav'});
}
function reference(ctx,time){
 const mobile = (typeof navigator !== 'undefined' && (/iPhone|iPad|iPod|Android|Mobile/i.test(navigator.userAgent) ||
  (navigator.maxTouchPoints > 1 && (navigator.platform === 'MacIntel' || globalThis.matchMedia?.('(pointer: coarse)').matches))));
 if(mobile){
   // v139 +3.52 dB RMS. Sustain the note and soften the high harmonics to keep peaks below 0.51.
   const sr=ctx.sampleRate, duration=1.04, attack=.03, release=.85;
   const buffer=ctx.createBuffer(1,Math.round(duration*sr),sr);
   const samples=buffer.getChannelData(0);
   for(let i=0;i<samples.length;i++){
     const t=i/sr, p=2*Math.PI*220*t;
     const env=t<attack ? .5-.5*Math.cos(Math.PI*t/attack)
       : t<release ? 1-.04*(t-attack)/(release-attack)
       : .48+.48*Math.cos(Math.PI*(t-release)/(duration-release));
     samples[i]=env*(.39832*Math.sin(p)+.19120*Math.sin(2*p)+.03585*Math.sin(3*p)+.01593*Math.sin(4*p));
   }
   const note=ctx.createBufferSource();
   note.buffer=buffer;
   note.connect(ctx.destination);
   note.start(time);
   return;
 }
 const partials = [[1,.14],[2,.05],[3,.018],[4,.009]];
 for(const [harmonic,level] of partials){
   const osc=ctx.createOscillator(),amp=ctx.createGain();
   osc.frequency.value=220*harmonic;
   amp.gain.setValueAtTime(0,time);
   amp.gain.linearRampToValueAtTime(level,time+.012);
   amp.gain.exponentialRampToValueAtTime(.00005,time+1.04);
   osc.connect(amp).connect(ctx.destination);osc.start(time);osc.stop(time+1.05);
 }
}
let session=null;
function release(s){
 clearTimeout(s.watch);clearInterval(s.paint);
 s.wake?.release?.().catch?.(()=>{});s.wake=null;
 s.stream?.getTracks().forEach(t=>t.stop());
 s.node?.disconnect();s.src?.disconnect();s.ctx?.close().catch(()=>{});
 if(session===s)session=null;
}
function cancelCheck(message=''){
 if(!session)return;
 release(session);ready();$('error').textContent=message;
}
$('abort').onclick=()=>cancelCheck();
window.addEventListener('pagehide',()=>cancelCheck());
document.addEventListener('visibilitychange',()=>{
 if(document.hidden&&session?.recording)cancelCheck('录音已中断，请保持页面在前台再测一次。');
});
async function complete(s){
 if(s!==session)return;
 const x=s.samples,sr=s.ctx.sampleRate;
 release(s);
 $('abort').hidden=true;$('cue').textContent='正在分析';$('subcue').textContent='整理五段录音…';$('count').textContent='0';
 await new Promise(resolve=>setTimeout(resolve,60));
 try{
   const frames=C.scanRecording({sampleRate:sr,length:x.length,numberOfChannels:1,getChannelData:()=>x},Y.detectPitchYIN,PLAN.seconds);
   renderTest(assess(frames),toWav(x,sr));
   if($('mode'))$('mode').hidden=false;
 }catch(e){ready();$('error').textContent='本次分析没有完成，请重新测试。'}
}
async function captureNode(ctx,receive){
 if(ctx.audioWorklet&&window.AudioWorkletNode){
  const js=`class VoiceInput extends AudioWorkletProcessor {
    constructor(){super();this.bufs=[new Float32Array(1024),new Float32Array(1024)];this.bi=0;this.p=0;}
    process(inputs){
      const ch=inputs[0]&&inputs[0][0];
      if(!ch)return true;
      let chunk=this.bufs[this.bi];
      for(let j=0;j<ch.length;j++){
       if(this.p===0)this.start=currentFrame+j;
       chunk[this.p++]=ch[j];
       if(this.p===1024){
         this.port.postMessage({x:chunk,at:this.start});
         this.bi^=1;chunk=this.bufs[this.bi];this.p=0;
       }
      }
      return true;
    }
   }registerProcessor('voice-input',VoiceInput)`;
  const url=URL.createObjectURL(new Blob([js],{type:'text/javascript'}));
  try{
    await ctx.audioWorklet.addModule(url);
    const node=new AudioWorkletNode(ctx,'voice-input',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1]});
    node.port.onmessage=e=>receive(e.data.x,e.data.at);
    return node;
  }catch{}finally{URL.revokeObjectURL(url)}
 }
 const node=ctx.createScriptProcessor(2048,1,1);
 let at;
 node.onaudioprocess=e=>{
  const x=e.inputBuffer.getChannelData(0);
  at??=Math.round(ctx.currentTime*ctx.sampleRate)-x.length;
  receive(x,at);at+=x.length;
 };
 return node;
}
$('start').onclick=async()=>{
 if(session)return;
 if(!navigator.mediaDevices?.getUserMedia){$('error').textContent='请在 Safari 或 Chrome 中打开此页面并允许使用麦克风。';return}
 $('error').textContent='';$('startLabel').textContent='正在准备麦克风…';$('start').disabled=true;
 if($('mode'))$('mode').hidden=true;
 const s=session={};
 try{
  const Ctor=window.AudioContext||window.webkitAudioContext;
  let ctx;try{ctx=new Ctor({latencyHint:'interactive'})}catch{ctx=new Ctor()}
  s.ctx=ctx;
  const resume=ctx.resume().catch(()=>{});
  const stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:false,autoGainControl:false,noiseSuppression:false}});
  if(session!==s){stream.getTracks().forEach(t=>t.stop());return}
  s.stream=stream;
  navigator.wakeLock?.request?.('screen').then(lk=>{if(session===s)s.wake=lk;else lk?.release?.().catch(()=>{})}).catch(()=>{});
  const trk=stream.getAudioTracks?.()?.[0],st=trk?.getSettings?.()||{},srIn=Number(st.sampleRate)||0,lbl=String(trk?.label||'');
  if((srIn>0&&srIn<24000)||/hands-free|ag audio|\bhfp\b|\bsco\b/i.test(lbl)){
   $('error').textContent=`检测到蓝牙通话/窄带麦${srIn?` (${srIn} Hz)`:''}，高频泛音可能受限，建议改用内置麦或有线耳机。`;
  }
  s.watch=setTimeout(()=>{if(s===session)cancelCheck('麦克风启动超时，请重新打开页面。')},9000);
  await resume;if(session!==s)return;
  if(ctx.state!=='running')await ctx.resume();
  if(session!==s)return;
  const sr=ctx.sampleRate;s.samples=new Float32Array(PLAN.seconds*sr);
  let first=null,end=0;
  function receive(x,at){
   if(session!==s)return;
   if(first===null){
    first=Math.ceil((ctx.currentTime+.12)*sr);
    reference(ctx,first/sr+.13);
    s.recording=true;
    $('ready').hidden=$('intro').hidden=true;$('live').hidden=$('during').hidden=$('abort').hidden=false;
    $('test').classList.add('running');scrollTop();
    guide(0);clearTimeout(s.watch);
    s.watch=setTimeout(()=>{if(s===session)cancelCheck('录音中断，请保持页面在前台再试。')},(PLAN.seconds+4)*1000);
    s.paint=setInterval(()=>guide(Math.min(PLAN.seconds-.001,Math.max(0,ctx.currentTime-first/sr))),50);
   }
   const offset=at-first,from=Math.max(0,-offset),to=Math.min(x.length,s.samples.length-offset);
   if(offset>end+sr*.15){cancelCheck('声音输入中断，请重新测一次。');return}
   if(to>from){
     s.samples.set(x.subarray(from,to),Math.max(0,offset));
     let energy=0;for(let i=from;i<to;i++)energy+=x[i]*x[i];
     volume=Math.min(1,Math.sqrt(energy/(to-from))*9);
     end=offset+to;
   }
   if(end>=s.samples.length)complete(s);
  }
  s.src=ctx.createMediaStreamSource(stream);
  s.node=await captureNode(ctx,receive);
  if(session!==s){s.node.disconnect();return}
  const mute=ctx.createGain();mute.gain.value=0;
  s.src.connect(s.node).connect(mute).connect(ctx.destination);
  stream.getAudioTracks()[0].onended=()=>{if(session===s)cancelCheck('麦克风已断开，请重试。')};
 }catch(e){
  if(session===s)cancelCheck(e.name==='NotAllowedError'?'请在网站设置中允许麦克风，然后再点开始检测。':'麦克风无法启动，请关闭其他录音应用，在 Safari 或 Chrome 中重试。');
 }
};



 return function showCheck(){
   scrollTop();
   draw();
 };
}
