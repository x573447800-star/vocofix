import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=f=>readFileSync(new URL('../public/'+f,import.meta.url),'utf8');
const app=read('app.js'),studio=read('voloco-studio.js'),css=read('practice.css'),html=read('index.html');
for(const id of ['vfCapture','vfActions','vfInputs','vfMix','vfMixHint','vfBeatLane','vfVoiceLane','vfClock','vfDaily','vfTestMic']){
  assert.equal(html.split('id="'+id+'"').length,2,id);
}
const mode=app.slice(app.indexOf('function switchMode('),app.indexOf('function switchSubTool('));
const protect=studio.slice(studio.indexOf('    protectCapture(){'),studio.indexOf('    stopAll() {'));
for(const [recording,processingTake,isRec] of [[true,false,false],[false,true,false],[false,false,true]]){
 const els={statusText:{},recordBtn:{scrollIntoView(){}}},mixHint={};
 const invoke=new Function('isRecording','processingTake','isRec','els','mixHint',
 'const trVF=(a,b)=>b,tr=trVF,recordStarting=false,importingVocal=false,recBtn=els.recordBtn,volocoCtrl={'+protect+'};'+mode+';return switchMode("history");');
 assert.equal(invoke(recording,processingTake,isRec,els,mixHint),false);
 assert(els.statusText.textContent||mixHint.textContent);
}
assert.deepEqual([...html.matchAll(/data-view="(\w+)"/g)].map(m=>m[1]),['diag','scales','tools','studio','history']);
assert.deepEqual([...html.matchAll(/data-subtool="(\w+)"/g)].map(m=>m[1]),['keyboard','pitch','metro','warmups']);
assert(!/人声特效工作室|一键棚录预设|preset_title/.test(html));
assert(/id="tabToolsBtn"[^>]*aria-current="page"/.test(html));
assert(/id="toolsPanel"[^>]*class="space-y-6"/.test(html));
assert(/id="diagPanel"[^>]*class="hidden space-y-6"/.test(html));
assert(app.includes("studio:'棚录'"));
assert(!/vfFold|tools_desc|hero_sub|warmups_desc|studio_intro|drill_card_sub|history_desc/.test(html));
assert.equal(css.split('{').length,css.split('}').length);
const nodes={};
const lookup=id=>nodes[id]??={classList:{
 hidden:true,contains(){return this.hidden},toggle(k,v){if(k==='hidden')this.hidden=v}
},pause(){}};
const routes=app.slice(app.indexOf('function switchMode('),app.indexOf("document.querySelectorAll('.nav-btn').forEach((btn) => {\n  btn.addEventListener",app.indexOf('function switchSubTool(')));
const route=new Function('elVF',`
 let playbackRequest=0;
 const isRecording=false,tunerActive=false,volocoCtrl=null,pianoCtrl=null,metroCtrl=null;
 const document={getElementById:elVF,querySelectorAll:()=>[]},els={reportAudioPlayer:elVF('player')};
 const location={pathname:'/',search:'',hash:''},window={scrollTo(){},history:{replaceState(a,b,url){location.hash=url.slice(1)}}};
 function stopHistoryAudio(){} function stopMicTest(){} function scrollSelectedTake(){} function stopRefTone(){}
 ${routes}
 return {switchMode,switchSubTool,location};
`)(lookup);
route.switchMode('warmups');
assert.equal(lookup('toolsPanel').classList.hidden,false);
assert.equal(lookup('warmupsPanel').classList.hidden,false);
route.switchSubTool('pitch');
assert.equal(route.location.hash,'#tools');
assert.equal(lookup('warmupsPanel').classList.hidden,true);
assert.equal(lookup('pitchPanel').classList.hidden,false);
route.switchMode('warmups');route.switchMode('diag');route.switchMode('tools');
assert.equal(lookup('keyboardPanel').classList.hidden,false);
assert(css.includes('#vfActions{order:-3;'));
assert(css.includes('env(safe-area-inset-bottom'));
assert(css.includes('#vfMix .mixActions{order:-5;'));
// v173：取消步骤大卡片，主面板直达录制、导入、音效与音轨调节。
assert.ok(html.includes('vfStudioConsole') && !html.includes('class="vfStepNo"'));
assert.ok(/<details id="vfAdvanced" class="vfAdvanced">/.test(html),'advanced starts collapsed');
{const adv=html.slice(html.indexOf('id="vfAdvanced"'),html.indexOf('</details>',html.indexOf('id="vfAdvanced"')));
 for(const id of ['vfKnobs','fxReverb','fxComp','fxAir','fxDouble'])assert.ok(adv.includes('id="'+id+'"'),id+' inside advanced');
 for(const id of ['vfTracks','fxVocalVol','fxVocalSync','fxBeatVol'])assert.ok(!adv.includes('id="'+id+'"'),id+' visible outside advanced');}
for(const id of ['fxRecordBtn','fxVocalUpload','vfBeatLauncher','fxPlayBtn','fxAbBtn','fxExportBtn','fxVocalName','fxClearVocalBtn','fxBeatName','fxClearBeatBtn','fxBeatUpload','fxStatus'])assert.equal(html.split('id="'+id+'"').length,2,id);
assert.ok(!html.includes('bg-violet')&&!/棚录特效已开启/.test(studio),'no purple/old AB wording');
assert(css.includes('var(--vfHeight,100dvh)'));
let stop=0;
const finish=new Function('mediaRec','recBtn','recBeatSrc','const isRec=true;function stopStudioTimer(){};'+studio.slice(studio.indexOf('  function finishTake()'),studio.indexOf("  document.addEventListener('visibilitychange'",studio.indexOf('  function finishTake()')))+';return finishTake')({state:'recording',stop(){stop++;this.state='inactive'}},{},null);
finish();finish();assert.equal(stop,1);
console.log('Mobile DOM, five primary views, practice routes, switch guard and interruption tests passed');

const elements={};
const get=id=>elements[id]??={
  expanded:'false',getAttribute(){return this.expanded},
  setAttribute(key,v){this.expanded=v},addEventListener(){},scrollIntoView(){}
};
let replay=-1,paused=0;
const goal={value:'auto'},player={src:'blob:take',paused:true,ended:false,addEventListener(){},pause(){this.paused=true;paused++}};
const setup=new Function('elVF','goalSelect','els','playSelectedTake','syncTakeProgress','MutationObserver',
  'const trVF=(a,b)=>a;let playbackRequest=0;const window={addEventListener(){}};function scrollSelectedTake(){};'+
  app.slice(app.indexOf('function phoneLabels()'),app.indexOf("window.addEventListener('hashchange'",app.indexOf('function phoneLabels()')))+
  ';setupPhone();return {phoneLabels}')(get,goal,{reportAudioPlayer:player,statusText:{textContent:'',classList:{remove(){}}}},sec=>replay=sec,()=>{},class{observe(){}});
get('vfReplay').onclick();assert.equal(replay,0);
player.paused=false;get('vfReplay').onclick();assert.equal(paused,1);
assert.equal(get('vfReplay').textContent,'▶ 原声回放');
assert.ok(!html.includes('id="vfRetry"'));
assert.ok(html.indexOf('id="vfActions"')<html.indexOf('id="vfReplay"')&&html.indexOf('id="vfReplay"')<html.indexOf('id="vfStatusRow"'));
let source;
const narrow={matches:true};
const move=new Function('narrow','launcher','quick','direct',
  studio.slice(studio.indexOf('function placeImport()'),studio.indexOf('  placeImport();'))+';return placeImport')(
    narrow,{before(){source='actions'}},{prepend(){source='lane'}},{});
for(const mobile of [true,false,true]){
  narrow.matches=mobile;move();assert.equal(source,mobile?'actions':'lane');
}
console.log('Phone playback, compact entry and responsive import tests passed');

// v165：报告精简但保留核心评分和原声回听；独立棚录对齐控件保留。
assert.ok(/id="vDetails" hidden style="display:none"/.test(html));
assert.ok(!read('check30.js').includes('id="detailPanel"'));
assert.ok(read('check30.js').includes('id="summaryCards"') && read('check30.js').includes('id="listen"'));
assert.ok(html.includes('id="fxVocalSync" type="range" min="-1000" max="300"'));

// v169：分析主界面没有60秒检测入口，原背景、核心操作和旧课堂二维码保留。
assert.ok(html.includes('id="vfAnalysisHero"') && html.includes('src="./voice-stage.jpg"'));
assert.ok(html.includes('id="analysisHeading"') && html.includes('发现你的声音问题'));
assert.ok(!html.includes('id="vfCheck30"') && !html.includes('id="vfCheckDialog"'));
assert.ok(!app.includes('openVoiceCheck') && !app.includes('mountVoiceCheck'));
assert.ok(html.indexOf('id="vfActions"') < html.indexOf('id="vfStatusRow"'));
assert.ok(html.includes('id="recordBtn"') && html.includes('id="fileInput"'));
assert.ok(html.includes('id="silkWaveCanvas"') && html.includes('id="timerDisplay"') && html.includes('id="vfReplay"'));
assert.ok(css.includes('#diagPanel:has(#vfCapture.busy) #vfAnalysisHero{display:none}'));
assert.ok(read('check30.html').includes('check30.js?v=165'));
console.log('v169: analysis hero, primary actions, recording/report UI and legacy QR verified');

// v171：移动端按钮简化为“导入伴奏”，仍调用原伴奏库功能，桌面标签保持。
assert.ok(studio.includes("narrow.matches?tr('导入伴奏','Import backing'):beatBuffer?tr('伴奏库 / 更换','Library / Replace')"));
assert.ok(!studio.includes('曲库与导入'));
assert.ok(html.includes('id="vfBeatLauncher" disabled class="vfGhost">导入伴奏'));

// v173：明确的本地文件选择入口、错误在首屏、单一棚录控制台。
assert.ok(html.includes('id="fxVocalImportBtn"') && html.includes('id="fxVocalUpload" type="file" hidden'));
assert.ok(!html.includes('id="fxVocalUpload" type="file" accept='));
assert.ok(studio.includes("ensureAudioSession('play-and-record')"));
assert.ok(studio.includes("vocalImportBtn?.addEventListener('click'"));
assert.ok(html.indexOf('id="vfBeatLauncher"') < html.indexOf('id="fxPlayBtn"'));
assert.ok(html.indexOf('id="fxExportBtn"') < html.indexOf('id="vfStep2Title"'));
assert.ok(html.indexOf('id="fxStatus"') < html.indexOf('id="vfStep2Title"'));
assert.ok(html.indexOf('id="vfTracks"') < html.indexOf('id="vfAdvanced"'));
assert.ok(app.includes('URL.createObjectURL(louderPreview || blob)'));
assert.ok(app.includes('saveDiagnosisHistory(report,audioBlob,clipTitle)'));

// v178：主屏幕音频恢复状态必须在应用初始化前声明。
assert.ok(app.indexOf("let restoreAudioPending=")<app.indexOf("  setupAudioRecovery();"));

// v179：「唱一段」不带标点；节拍器采用与键盘音色同款单按钮循环切拍号。
assert.ok(html.includes('<span data-zh="唱一段" data-en="Sing a phrase">唱一段</span>'));
assert.ok(!html.includes('唱一段，'));
assert.ok(html.includes('id="metroMeterBtn" class="drill-tone-badge') && html.includes('id="metroMeterLabel"'));
assert.ok(!html.includes('id="metroMeters"'));


// v180：录音回调预检、独立伴奏时钟与跟唱中监听调节；首屏不自动展开高级区。
assert.ok(studio.includes('if(await recorder.waitReady())clockCapture=true'));
assert.ok(studio.includes('recorder.dispose();recorder=null'));
assert.ok(studio.includes('marker.start(at);backingSrc.start(at)'));
assert.ok(studio.includes('if (recBeatGain) recBeatGain.gain.value = state.beatVol'));
assert.ok(html.includes('id="vfStudioMonitor" hidden'));
assert.ok(html.includes('id="vfStudioProgress"'));
assert.ok(!studio.includes('if(adv)adv.open=true'));
assert.ok(html.indexOf('id="vfAdvanced"')>html.indexOf('id="fxVocalSync"'));
assert.ok(css.includes('.busy:has(#vfStudioMonitor:not([hidden])) .vfStudioLevels'));

// v181：开嗓与工具独立入口、五个无文字图标、删除冗余控件。
route.switchMode('scales');
assert.equal(lookup('scalesPanel').classList.hidden,false);
assert.equal(lookup('toolSubNav').classList.hidden,true);
assert.equal(route.location.hash,'#scales');
route.switchMode('tools');
assert.equal(lookup('scalesPanel').classList.hidden,true);
assert.equal(lookup('keyboardPanel').classList.hidden,false);
assert.equal(lookup('toolSubNav').classList.hidden,false);
assert.ok(!html.includes('id="recoverAudioBtn"')&&!html.includes('id="drillRecordCheckBtn"')&&!html.includes('id="drillStatusLeft"')&&!html.includes('id="drillStatusRight"'));
assert.deepEqual([...html.matchAll(/data-instrument="(\w+)"/g)].map(m=>m[1]),['grand','guitar','ukulele','violin','epiano']);
assert.ok(css.includes('grid-template-columns:repeat(5,minmax(0,1fr))'));
console.log('v181: five equal primary routes, icon-only picker, removed controls and automatic session recovery');

// v182：全屏分析页不影响其他页面，初始只显示录音与导入，非初始状态保留报告和回听。
assert.ok(css.includes('html:has(#diagPanel:not(.hidden)) body #workArea::before'));
assert.ok(css.includes("url('./voice-stage-portrait-182.jpg')"));
assert.ok(css.includes('#diagPanel:has(#reportSection.hidden) :is(#vfKeepRow,#vfPrivacy)'));
assert.ok(css.includes('#vfCapture:not(.busy):has(#vfReplay:disabled) #reportAudioWrap'));
assert.ok(css.includes('#vfCapture:not(.busy) #vfStatusRow:has(#statusText.freeTitle)'));
assert.ok(html.includes('data-build="200"') && html.includes('practice.css?v=200'));
assert.ok(html.includes('id="recordBtn"') && html.includes('id="fileInput"') && html.includes('id="reportSection"'));
console.log('v182: immersive analysis background, minimal recording controls, retained error and report flow');

// v183 & v195：六张沉浸式背景，左右滑动换背景；v195 移除右上角图片图标，改为首次打开屏幕浮现左右滑动提示。
const bg=read('background-picker.js');
assert.ok(!html.includes('id="vfBackgroundBtn"'), 'top-right picture icon removed in v195');
assert.ok(html.includes('id="vfSwipeHint"') && html.includes('左右滑动切换背景'), 'first-visit swipe hint present');
assert.ok(html.includes('id="vfBackgroundDots"') && html.includes('听听你的声音'));
assert.ok(html.includes('background-picker.js?v=195'));
assert.equal([...bg.matchAll(/voice-stage-[a-z-]+-183b\.jpg/g)].length,5);
assert.ok(bg.includes("work.addEventListener('touchstart'")&&bg.includes("work.addEventListener('touchend'"));
assert.ok(bg.includes("report.classList.contains('hidden')")&&bg.includes("!capture.classList.contains('busy')"));
assert.ok(bg.includes("localStorage.setItem(key,selected)") && bg.includes("dx<0?1:-1"));
assert.ok(bg.includes("vf_bg_swipe_hint_seen") && bg.includes('maybeShowSwipeHint') && bg.includes('dismissSwipeHint'));
assert.ok(css.includes('.vfSwipeHint') && css.includes('vfSwipeThumbGlide'));
assert.ok(css.includes('html body{padding-top:0;padding-bottom:0;min-height:100dvh}'));
assert.ok(css.includes('padding-top:var(--vf-safe-top)'));
assert.ok(css.includes('max(var(--vf-measured-dock,64px),var(--dock,64px))'));
console.log('v183/v195: swipe background switch, removed top-right image button, first-visit swipe hint & safe-area verified');

// v184：收起报告不删除录音，允许恢复最近报告，且关闭手势只在已完成报告时有效。
assert.ok(html.includes('id="vfReportClose"')&&html.includes('id="vfLastReportOpen"'));
const dismiss=app.slice(app.indexOf('function dismissReport()'),app.indexOf('function setupPhone()'));
assert.ok(dismiss.includes("els.reportSection.classList.add('hidden')"));
assert.ok(dismiss.includes('els.reportAudioPlayer.pause()')&&dismiss.includes('++playbackRequest'));
assert.ok(!dismiss.includes('URL.revokeObjectURL')&&!dismiss.includes('numberedTakes.splice'));
assert.ok(dismiss.includes('dy>=72')&&dismiss.includes('window.scrollY>8'));
assert.ok(css.includes('#diagPanel:has(#reportSection.hidden) #reportAudioWrap{display:none!important}'));
console.log('v184: report dismissal, gesture guard and session report preserved');

// v185：原背景不动，其他五张根据安全区下移。
assert.ok(css.includes('html[data-vf-background]:not([data-vf-background="original"]):has(#diagPanel:not(.hidden))'));
assert.ok(css.includes('background-position:center center,center var(--vf-stage-shift)'));
assert.ok(css.includes('calc(52px + var(--vf-safe-top,env(safe-area-inset-top,0px)) - 12px)'));
console.log('v185: only five non-original backgrounds get safe-area portrait shift');

// v200：手机/电脑全端默认直进声音分析首页，明确链接一律优先，同时验证 Creem 真付款链接与第 2 次 AI 门禁。
const homeRoutes=app.slice(app.indexOf('const defaultHomeMode='),app.indexOf("document.getElementById('brandHomeBtn')?.addEventListener"));
for(const isMobile of [true,false]){
  const {defaultHomeMode,routeFromHash}=new Function('mobilePlayback',homeRoutes+';return {defaultHomeMode,routeFromHash};')(isMobile);
  assert.equal(defaultHomeMode(),'diag');
  assert.equal(routeFromHash(''),'diag');
  for(const [hash,mode] of [['#diag','diag'],['#check30','diag'],['#check60','diag'],['#tools','tools'],['#piano','tools'],['#scales','scales'],['#studio','studio'],['#history','history'],['#warmups','warmups']])assert.equal(routeFromHash(hash),mode);
}
assert.ok(app.includes('switchMode(routeFromHash(location.hash)||defaultHomeMode())'));
assert.ok(html.includes('https://www.creem.io/product/prod_3n2SMhkz2pb4NXUC1aec4k') && app.includes('vf_en_free_ai_used') && app.includes("searchParams.get('pro') === 'activated'"));
console.log('v200: unified diag default home, Creem live checkout link, Pro return activation & 2nd-AI gate verified');

// v189–v192：防 OCR 默认隐藏 11 位联系号；弹窗按钮改为“复制导师微信号”且默认界面零裸露号码。
const i18nSrc = read('i18n.js');
const mainVisibleHtml = html.slice(0, html.indexOf('id="waitlistModal"')).replace(/<div id="vfCoachContactReveal"[\s\S]*?<\/div>/, '');
assert.ok(html.includes('id="vfCoachOffer"') && html.includes('¥49'));
assert.equal(html.split('id="vfCoachOffer"').length, 2, 'vfCoachOffer unique');
assert.equal(html.split('id="vfCopyWechatBtn"').length, 2, 'vfCopyWechatBtn unique');
assert.equal(html.split('id="vfCopySummaryBtn"').length, 2, 'vfCopySummaryBtn unique');
assert.equal(html.split('id="vfModalCopyWechatBtn"').length, 2, 'vfModalCopyWechatBtn unique');
assert.ok(html.includes('id="vfCoachContactReveal" class="vfCoachWechatRow" hidden'), 'report contact row hidden by default');
assert.ok(html.includes('id="vfModalContactReveal" class="vfCoachWechatRow" hidden'), 'modal contact row hidden by default');
assert.ok(!html.includes('19964341670') && !i18nSrc.includes('19964341670'), 'no raw 11-digit contact exposed in static HTML/i18n');
assert.ok(!/微信号|加微信|加我微信|微信直付|微信直联|打开微信/.test(mainVisibleHtml), 'no WeChat solicitation keywords in default visible screen');
assert.ok(html.includes('id="vfModalCopyWechatBtn"') && html.includes('>复制导师微信号</button>'), 'modal button reads 复制导师微信号');
assert.ok(html.indexOf('id="vfCoachOffer"') > html.indexOf('id="vDetails"') && html.indexOf('id="vfCoachOffer"') < html.indexOf('id="vfJoin"'));
assert.ok(!html.includes('AI 声乐老师深度听诊'), 'remove exaggerated AI vocal teacher wording');
assert.ok(app.includes("COACH_CONTACT_PARTS = ['199', '6434', '1670']") && app.includes('copyTextSafe') && app.includes('buildCoachCheckSummary'));
assert.ok(css.includes('#vfCoachOffer.vfCoachOffer') && css.includes('.vfCoachPrimaryBtn.is-copied'));
console.log('v192: anti-OCR default hiding, modal button 复制导师微信号, ¥49 coach CTA & click-to-reveal copy verified');

// v190–v191：右上角设置按钮紧挨月亮图标右侧，移除底部页脚；设置内顺序为「¥49 真人点评 → 分享链接 → 隐私 → 反馈 → 检查更新（最底）」。
assert.equal(html.split('id="vfSettingsBtn"').length, 2, 'vfSettingsBtn unique');
assert.equal(html.split('id="vfSettingsDialog"').length, 2, 'vfSettingsDialog unique');
assert.equal(html.split('id="vfSettingsShareBtn"').length, 2, 'vfSettingsShareBtn unique');
assert.ok(html.indexOf('id="themeToggleBtn"') < html.indexOf('id="vfSettingsBtn"'), 'settings button right of theme button');
assert.ok(!html.includes('<footer'), 'bottom footer bar removed for cleaner UI');
const setCoachIdx = html.indexOf('id="vfSettingsCoachBtn"');
const setShareIdx = html.indexOf('id="vfSettingsShareBtn"');
const setCheckIdx = html.indexOf('id="checkBuild"');
assert.ok(setCoachIdx > html.indexOf('id="vfSettingsDialog"') && setCoachIdx < setShareIdx && setShareIdx < setCheckIdx, 'settings order: coach -> share -> ... -> checkBuild last');
assert.ok(app.includes('openSettingsDialog') && app.includes('vfSettingsShareBtn') && css.includes('#vfSettingsDialog'));
console.log('v191: settings button, share link under ¥49, checkBuild at bottom and clean footer removal verified');

// v193–v194：安装弹窗改为「苹果安装教程」「安卓安装教程」，含 Safari 详细引导并彻底移除 ChatGPT 与内置浏览器提示。
assert.ok(app.includes('苹果安装教程') && app.includes('安卓安装教程') && app.includes('分享（箭头一样的图标）→ 查看更多 → 添加到主屏幕'), 'install modal must include exact Apple & Android guides');
assert.ok(!/ChatGPT|内置浏览器|in-app browser/i.test(app + html), 'remove ChatGPT / in-app browser wording');
console.log('v194: exact Apple & Android install guides verified and ChatGPT wording removed');
