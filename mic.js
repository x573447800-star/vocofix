// Shared microphone capture, permission errors and local level test.
export function micHint(error,zh=true,phase='input'){
  const t=(a,b)=>zh?a:b;
  const name=error?.name||'Error';
  const messages={
    PreviewBlocked:t('预览窗口没有麦克风权限。请在 Safari 或 Chrome 打开网站，或上传已有录音。','Open the site in Safari or Chrome, or upload a recording.'),
    ContextBlocked:t('此页面无法请求麦克风，请用浏览器打开 HTTPS 页面或本机文件。','Use HTTPS or open a local file in your browser.'),
    NotAllowedError:t('麦克风权限被拒绝。请在浏览器的网站设置中允许麦克风，再重试。','Allow microphone access in browser and system settings, then retry.'),
    NotFoundError:t('没有找到麦克风。请连接或选择系统输入设备。','Connect a microphone and select it as the audio input.'),
    NotReadableError:t('无法读取麦克风。请先停止其他录音，再检查系统输入设备。','Stop other recordings and check the audio input device.'),
    AbortError:t('录音被中断，请重试。','Capture interrupted. Retry.'),
    OverconstrainedError:t('当前输入设备不支持所需格式，请切换麦克风。','Select another input device.'),
    NoRecorder:t('浏览器不支持录音编码，请更新浏览器或上传录音。','Update your browser or upload an audio file.'),
    Suspended:t('音频暂停。请切回当前页面，重新点击录音。','Return to this page and tap Record again.')
  };
  const detail=phase==='input'?messages[name]:null;
  return (detail||t('未能启动'+({input:'麦克风',audio:'音频引擎',encoder:'录音编码',analysis:'音高检测'}[phase]||'录音')+'，请重试或上传音频。','Cannot start '+phase+'. Retry or upload a recording.'))+' ('+name+(detail?'':': '+String(error?.message||'').slice(0,110))+')';
}
function problem(name){return Object.assign(new Error(name),{name})}
export async function getMic(simple=false){
  const embedded=window.self!==window.top;
  const policy=document.permissionsPolicy||document.featurePolicy;
  if(policy?.allowsFeature?.('microphone')===false&&embedded)throw problem('PreviewBlocked');
  if(!navigator.mediaDevices?.getUserMedia||window.isSecureContext===false)throw problem(embedded?'PreviewBlocked':'ContextBlocked');
  const open=audio=>navigator.mediaDevices.getUserMedia({audio,video:false});
  try{return await open(simple?true:{autoGainControl:false,noiseSuppression:false,echoCancellation:false})}
  catch(e){
    if(embedded&&['NotAllowedError','SecurityError'].includes(e.name))throw problem('PreviewBlocked');
    if(!simple&&['TypeError','OverconstrainedError','ConstraintNotSatisfiedError'].includes(e.name))return open(true);
    throw e;
  }
}
export function makeRecorder(stream){
  if(!window.MediaRecorder)throw problem('NoRecorder');
  try{return new MediaRecorder(stream)}catch(e){
    if(e.name!=='NotSupportedError')throw e;
    for(const mimeType of ['audio/mp4','audio/webm;codecs=opus','audio/webm']){
      if(MediaRecorder.isTypeSupported?.(mimeType))try{return new MediaRecorder(stream,{mimeType})}catch{}
    }
    throw e;
  }
}
export function ensureAudioSession(type='playback'){
  try{
    if(globalThis.navigator?.audioSession && globalThis.navigator.audioSession.type!==type){
      globalThis.navigator.audioSession.type=type;
    }
  }catch{}
}
// iPhone 主屏幕 App 回到前台后可能保留已中断的系统音频会话。
export function isIosStandalone(){
  try {
    const n=globalThis.navigator;
    const ios=/iPhone|iPad|iPod/i.test(n?.userAgent||'')||(n?.platform==='MacIntel'&&n?.maxTouchPoints>1);
    return Boolean(ios&&(n?.standalone===true||globalThis.matchMedia?.('(display-mode: standalone)').matches));
  }catch{return false}
}
export function resetPlaybackSession(){
  // 只在所有录音结束、主动恢复或重新进入前台时调用。不会修改系统音量、存储或权限。
  try{if(globalThis.navigator?.audioSession)globalThis.navigator.audioSession.type='auto'}catch{}
  ensureAudioSession('playback');
}
export function closeAudioContext(ctx){
  try{if(ctx&&ctx.state!=='closed')Promise.resolve(ctx.close()).catch(()=>{})}catch{}
}
// WebKit 的 resume() 可能一直悬挂；限制等待，避免按钮永远处于假播放状态。
export async function resumePlaybackContext(ctx,timeoutMs=1800){
  if(!ctx||ctx.state==='closed')return false;
  if(ctx.state==='running')return true;
  let timer;
  try {
    await Promise.race([ctx.resume(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(problem('Suspended')),timeoutMs)})]);
    return ctx.state==='running';
  }catch{return false}finally{clearTimeout(timer)}
}
export function primeAudio(interactive=true){
  ensureAudioSession('play-and-record');
  const Ctor=window.AudioContext||window.webkitAudioContext;
  let ctx;
  try{ctx=interactive?new Ctor({latencyHint:'interactive'}):new Ctor()}
  catch{ctx=new Ctor()}
  if(ctx.state!=='running')ctx.resume().catch(()=>{});
  return ctx;
}
export async function muteSink(ctx){
  if(!ctx||typeof ctx.setSinkId!=='function')return false;
  try{await ctx.setSinkId({type:'none'});return true}
  catch{return false}
}
export function inspectInputTrack(stream,zh=true){
  const t=(a,b)=>zh?a:b;
  const track=stream?.getAudioTracks?.()?.[0]??stream?.getTracks?.()?.[0];
  if(!track)return {narrowband:false,bluetoothHfp:false,dspForced:false,sampleRate:null,label:'',warning:''};
  const settings=typeof track.getSettings==='function'?(track.getSettings()||{}):{};
  const label=String(track.label||'');
  const sr=Number(settings.sampleRate)||null;
  const narrowband=sr!==null&&sr>0&&sr<24000;
  const bluetoothHfp=/hands-free|ag audio|\bhfp\b|\bsco\b|headset.*bluetooth|bluetooth.*headset/i.test(label)||
    (/airpods|bluetooth|buds|wireless/i.test(label)&&narrowband);
  const dspForced=Boolean(settings.autoGainControl||settings.noiseSuppression||settings.echoCancellation);
  let warning='';
  if(narrowband||bluetoothHfp){
    const srNote=sr?` (${sr} Hz)`:'';
    warning=t(
      `检测到蓝牙通话/窄带麦克风${srNote}，高频泛音会被削减，建议切换为内置麦或有线耳机。`,
      `Bluetooth hands-free / narrowband mic detected${srNote}. High harmonics are clipped; use built-in or wired mic.`
    );
  }else if(dspForced){
    warning=t(
      '当前设备强制开启了系统降噪/自动增益，弱音与气声尾音可能被平滑。',
      'System noise suppression / auto-gain is forced on this device; soft breath tails may be smoothed.'
    );
  }
  return {narrowband,bluetoothHfp,dspForced,sampleRate:sr,label,warning};
}
let activeWakeLock=null,wakeLockRefs=0;
export async function holdWakeLock(){
  wakeLockRefs++;
  if(activeWakeLock&&!activeWakeLock.released)return activeWakeLock;
  if(!globalThis.navigator?.wakeLock?.request)return null;
  try{
    const lock=await globalThis.navigator.wakeLock.request('screen');
    activeWakeLock=lock;
    lock.addEventListener?.('release',()=>{if(activeWakeLock===lock)activeWakeLock=null});
    return lock;
  }catch{return null}
}
export async function releaseWakeLock(force=false){
  wakeLockRefs=force?0:Math.max(0,wakeLockRefs-1);
  if(wakeLockRefs>0||!activeWakeLock)return;
  const lock=activeWakeLock;
  activeWakeLock=null;
  try{await lock.release()}catch{}
}
export function readOutputLatencySec(ctx){
  if(!ctx)return 0;
  const base=Number(ctx.baseLatency);
  const out=Number(ctx.outputLatency);
  const raw=(Number.isFinite(base)&&base>0?base:0)+(Number.isFinite(out)&&out>0?out:0);
  if(raw<=0)return 0;
  return Math.min(0.22,Math.max(0,Number((raw+0.012).toFixed(3))));
}
const MEDIA_ACTIONS=['play','pause','stop','previoustrack','nexttrack'];
export function setMediaSession(meta={},handlers={}){
  const ms=globalThis.navigator?.mediaSession;
  if(!ms)return;
  try{
    if(typeof globalThis.MediaMetadata==='function'&&meta.title){
      ms.metadata=new globalThis.MediaMetadata({
        title:meta.title,
        artist:meta.artist||'VocoFix Studio',
        album:meta.album||'VocoFix'
      });
    }
    ms.playbackState=meta.state||'playing';
    for(const action of MEDIA_ACTIONS){
      try{ms.setActionHandler(action,handlers[action]||null)}catch{}
    }
  }catch{}
}
export function clearMediaSession(){
  const ms=globalThis.navigator?.mediaSession;
  if(!ms)return;
  try{
    ms.playbackState='none';
    for(const action of MEDIA_ACTIONS){
      try{ms.setActionHandler(action,null)}catch{}
    }
  }catch{}
}
export async function resumeMic(ctx){
  if(ctx.state==='running')return;
  let timer;
  try{await Promise.race([ctx.resume(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(problem('Suspended')),3000)})])}
  finally{clearTimeout(timer)}
  if(ctx.state!=='running')throw problem('Suspended');
}
export function meterTest(button,status,lang,busy){
  let current=null;
  const text=(a,b)=>lang()?a:b;
  function finish(msg){
    const run=current;if(!run)return;
    current=null;clearInterval(run.timer);run.stream?.getTracks().forEach(t=>t.stop());
    closeAudioContext(run.ctx);ensureAudioSession('playback');button.disabled=false;status.textContent=msg;
  }
  button.onclick=async()=>{
    if(current||busy()){status.textContent=text('请先结束录音。','Stop the active recording first.');return}
    button.disabled=true;
    const run=current={};let phase='input';
    status.textContent=text('请允许麦克风权限…','Allow microphone access…');
    try{
      phase='audio';const ctx=run.ctx=primeAudio();muteSink(ctx);phase='input';
    const stream=await getMic();
      if(current!==run){stream.getTracks().forEach(t=>t.stop());return}
      run.stream=stream;phase='audio';
      const trackDiag=inspectInputTrack(stream,lang());
      await resumeMic(ctx);if(current!==run)return;
      const meter=ctx.createAnalyser(),src=ctx.createMediaStreamSource(stream);src.connect(meter);
      const samples=new Float32Array(meter.fftSize);let peak=0,count=0;
      run.timer=setInterval(()=>{
        meter.getFloatTimeDomainData(samples);
        let v=0;for(const x of samples)v=Math.max(v,Math.abs(x));peak=Math.max(v,peak);
        status.textContent=text('请说话 · 输入电平 ','Speak · level ')+(v>0?Math.round(20*Math.log10(v))+' dBFS':'—');
        if(++count>=30){
          const baseMsg=peak>.003?text('已收到声音，可以开始录音。','Signal detected. Ready to record.'):text('已获授权，输入很弱或无声。请检查静音和输入设备。','Permission granted. Check mute and input level.');
          finish(trackDiag.warning?`${baseMsg} ${trackDiag.warning}`:baseMsg);
        }
      },100);
    }catch(e){if(current===run)finish(micHint(e,lang(),phase))}
  };
  const cancel=()=>finish('');
  window.addEventListener('pagehide',cancel);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)cancel()});
  return cancel;
}
