// 背景选择仅存储图片编号与首次滑动提示已看状态，不读写录音、报告或其他设置。
const scenes = [
  ['original','voice-stage-portrait-182.jpg','暖橙女声','Warm orange'],
  ['male-amber','voice-stage-male-amber-183b.jpg','琥珀男声','Amber'],
  ['female-violet','voice-stage-female-violet-183b.jpg','暮紫女声','Violet'],
  ['male-blue','voice-stage-male-blue-183b.jpg','深蓝男声','Midnight blue'],
  ['female-gold','voice-stage-female-gold-183b.jpg','暖金女声','Golden'],
  ['male-red','voice-stage-male-red-183b.jpg','酒红男声','Burgundy'],
];
const root=document.documentElement, dlg=document.getElementById('vfBackgroundPicker');
const trigger=document.getElementById('vfBackgroundBtn'), grid=document.getElementById('vfBackgroundGrid');
const key='vf_analysis_background';
const hintKey='vf_bg_swipe_hint_seen';
const dots=document.getElementById('vfBackgroundDots'), work=document.getElementById('workArea');
const swipeHint=document.getElementById('vfSwipeHint');
const analysis=document.getElementById('diagPanel'), capture=document.getElementById('vfCapture'), report=document.getElementById('reportSection');
const warmed=new Map();
function canSwipe(){return !analysis.classList.contains('hidden')&&!capture.classList.contains('busy')&&report.classList.contains('hidden')&&!(dlg&&dlg.open)}
for(const [id] of scenes){
  const dot=document.createElement('i');
  dot.dataset.scene=id;
  dots.append(dot);
}
function preloadNeighbors(){
  if(!canSwipe())return;
  const index=scenes.findIndex(s=>s[0]===selected);
  for(const step of [-1,1]){
    const next=scenes[(index+step+scenes.length)%scenes.length];
    if(!warmed.has(next[0])){const img=new Image();img.decoding='async';img.src='./'+next[1];warmed.set(next[0],img)}
  }
}
let selected='original';
try{selected=localStorage.getItem(key)||'original'}catch{}
function applyScene(id,save=false){
  const scene=scenes.find(s=>s[0]===id)||scenes[0];
  selected=scene[0];
  root.dataset.vfBackground=selected;
  root.style.setProperty('--vf-stage-image','url("./'+scene[1]+'")');
  if(save)try{localStorage.setItem(key,selected)}catch{}
  grid?.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.background===selected)));
  dots.querySelectorAll('i').forEach(dot=>dot.classList.toggle('active',dot.dataset.scene===selected));
  preloadNeighbors();
}
applyScene(selected);

// 首次打开分析首页时在屏幕中段优雅浮现「左右滑动切换背景」提示，滑动一次或 4.8 秒后自动消退并记住状态。
let hintShowTimer=0, hintHideTimer=0, hintFadeTimer=0, hintShownThisLoad=false;
function hasSeenSwipeHint(){
  try{return localStorage.getItem(hintKey)==='1'}catch{return false}
}
function markSwipeHintSeen(){
  try{localStorage.setItem(hintKey,'1')}catch{}
}
function dismissSwipeHint(persist=true){
  clearTimeout(hintShowTimer);hintShowTimer=0;
  clearTimeout(hintHideTimer);hintHideTimer=0;
  clearTimeout(hintFadeTimer);hintFadeTimer=0;
  if(persist)markSwipeHintSeen();
  if(!swipeHint||swipeHint.hidden)return;
  swipeHint.classList.remove('is-visible');
  hintFadeTimer=setTimeout(()=>{if(!swipeHint.classList.contains('is-visible'))swipeHint.hidden=true},280);
}
function maybeShowSwipeHint(){
  if(!swipeHint||hintShownThisLoad||hasSeenSwipeHint())return;
  if(!canSwipe())return;
  hintShownThisLoad=true;
  clearTimeout(hintShowTimer);
  hintShowTimer=setTimeout(()=>{
    if(!canSwipe()||hasSeenSwipeHint()){hintShownThisLoad=false;return}
    swipeHint.hidden=false;
    requestAnimationFrame(()=>swipeHint.classList.add('is-visible'));
    markSwipeHintSeen();
    hintHideTimer=setTimeout(()=>dismissSwipeHint(true),4800);
  },360);
}

function fillGrid(){
  if(!grid)return;
  if(grid.childElementCount){
    grid.querySelectorAll('button').forEach((b,i)=>b.setAttribute('aria-label',root.lang.startsWith('zh')?scenes[i][2]:scenes[i][3]));
    return;
  }
  for(const [id,src,zh,en] of scenes){
    const b=document.createElement('button');
    b.type='button'; b.dataset.background=id;b.setAttribute('aria-pressed',String(id===selected));
    b.setAttribute('aria-label',root.lang.startsWith('zh')?zh:en);
    const im=document.createElement('img');im.src='./'+src;im.alt='';im.width=1080;im.height=1920;im.decoding='async';
    const check=document.createElement('span');check.className='vfBgCheck';check.textContent='✓';check.setAttribute('aria-hidden','true');
    b.append(im,check);b.addEventListener('click',()=>{applyScene(id,true);dlg?.close()});grid.append(b);
  }
}
trigger?.addEventListener('click',()=>{fillGrid();dlg?.showModal()});
document.getElementById('vfBackgroundClose')?.addEventListener('click',()=>dlg?.close());
dlg?.addEventListener('click',e=>{if(e.target===dlg)dlg.close()});

// 取真实导航高度，避免 iOS 安全区、浏览器地址栏和紧凑屏幕导致按钮落到屏外。
const rail=document.getElementById('rail');
function measureDock(){root.style.setProperty('--vf-measured-dock',Math.ceil(rail.getBoundingClientRect().height)+'px')}
measureDock();window.addEventListener('resize',measureDock,{passive:true});
if(window.ResizeObserver)new ResizeObserver(measureDock).observe(rail);

function stepScene(dx){
  const index=scenes.findIndex(s=>s[0]===selected);
  applyScene(scenes[(index+(dx<0?1:-1)+scenes.length)%scenes.length][0],true);
  dismissSwipeHint(true);
}

// 左右滑动仅作用于空闲分析首页。保留系统边缘手势、竖向滚动、缩放与所有原有按钮。
let gesture=null;
work.addEventListener('touchstart',e=>{
  gesture=null;
  if(!canSwipe()||e.touches.length!==1||e.target.closest('button,label,input,select,a,dialog,textarea'))return;
  const t=e.touches[0];
  if(t.clientX<22||t.clientX>innerWidth-22)return;
  gesture={id:t.identifier,x:t.clientX,y:t.clientY,time:performance.now()};
},{passive:true});
work.addEventListener('touchmove',e=>{if(e.touches.length!==1)gesture=null},{passive:true});
work.addEventListener('touchcancel',()=>{gesture=null},{passive:true});
work.addEventListener('touchend',e=>{
  const g=gesture;gesture=null;
  if(!g||!canSwipe()||performance.now()-g.time>1100||e.touches.length)return;
  const t=Array.from(e.changedTouches).find(t=>t.identifier===g.id);if(!t)return;
  const dx=t.clientX-g.x,dy=t.clientY-g.y;
  if(Math.abs(dx)<42||Math.abs(dx)<Math.abs(dy)*1.4)return;
  stepScene(dx);
},{passive:true});

// 桌面端同样支持鼠标左右拖拽换背景（不干扰按钮与文字选择）
let mouseDrag=null;
work.addEventListener('pointerdown',e=>{
  mouseDrag=null;
  if(e.pointerType!=='mouse'||e.button!==0||!canSwipe()||e.target.closest('button,label,input,select,a,dialog,textarea'))return;
  mouseDrag={x:e.clientX,y:e.clientY,time:performance.now()};
});
work.addEventListener('pointerup',e=>{
  const g=mouseDrag;mouseDrag=null;
  if(!g||e.pointerType!=='mouse'||!canSwipe()||performance.now()-g.time>1100)return;
  const dx=e.clientX-g.x,dy=e.clientY-g.y;
  if(Math.abs(dx)<56||Math.abs(dx)<Math.abs(dy)*1.4)return;
  stepScene(dx);
});

function syncSwipeState(){
  preloadNeighbors();
  if(canSwipe())maybeShowSwipeHint();
  else dismissSwipeHint(false);
}
new MutationObserver(syncSwipeState).observe(analysis,{attributes:true,attributeFilter:['class']});
new MutationObserver(syncSwipeState).observe(capture,{attributes:true,attributeFilter:['class']});
new MutationObserver(syncSwipeState).observe(report,{attributes:true,attributeFilter:['class']});
syncSwipeState();
