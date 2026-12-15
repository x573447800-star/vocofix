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
export function primeAudio(){
  const ctx=new (window.AudioContext||window.webkitAudioContext)();
  if(ctx.state!=='running')ctx.resume().catch(()=>{});
  return ctx;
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
    run.ctx?.close().catch(()=>{});button.disabled=false;status.textContent=msg;
  }
  button.onclick=async()=>{
    if(current||busy()){status.textContent=text('请先结束录音。','Stop the active recording first.');return}
    button.disabled=true;
    const run=current={};let phase='input';
    status.textContent=text('请允许麦克风权限…','Allow microphone access…');
    try{
      phase='audio';const ctx=run.ctx=primeAudio();phase='input';
    const stream=await getMic();
      if(current!==run){stream.getTracks().forEach(t=>t.stop());return}
      run.stream=stream;phase='audio';
  
      await resumeMic(ctx);if(current!==run)return;
      const meter=ctx.createAnalyser(),src=ctx.createMediaStreamSource(stream);src.connect(meter);
      const samples=new Float32Array(meter.fftSize);let peak=0,count=0;
      run.timer=setInterval(()=>{
        meter.getFloatTimeDomainData(samples);
        let v=0;for(const x of samples)v=Math.max(v,Math.abs(x));peak=Math.max(v,peak);
        status.textContent=text('请说话 · 输入电平 ','Speak · level ')+(v>0?Math.round(20*Math.log10(v))+' dBFS':'—');
        if(++count>=30)finish(peak>.003?text('已收到声音，可以开始录音。','Signal detected. Ready to record.'):text('已获授权，输入很弱或无声。请检查静音和输入设备。','Permission granted. Check mute and input level.'));
      },100);
    }catch(e){if(current===run)finish(micHint(e,lang(),phase))}
  };
  const cancel=()=>finish('');
  window.addEventListener('pagehide',cancel);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)cancel()});
  return cancel;
}
