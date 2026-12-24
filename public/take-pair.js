import { getMic, makeRecorder, micHint, inspectInputTrack, holdWakeLock, releaseWakeLock, ensureAudioSession } from './mic.js?v=178';
// Keep object URLs only for this tab. No upload or diagnosis.
export function createPair(root, pauseLesson) {
  const pairs = new Map();
  let pair, session, player, zh;
  const t = (cn,en) => zh ? cn : en;
  const label = i => i ? t('练后','After') : t('练前','Before');
  const el = id => root.querySelector('#'+id);
  const status = msg => { el('pairStatus').textContent = msg; };
  function stopAudio() {
    if (player) {
      player.onended = player.onerror = null;
      player.pause();
      player = null;
    }
  }
  function draw() {
    for (let i=0;i<2;i++) {
      const rec = el('take'+i), play = el('hear'+i);
      rec.disabled = !!session && (session.i !== i || !session.rec || session.rec.state === 'inactive');
      rec.textContent = session?.i === i ? (session.rec ? '■ '+t('停止','Stop') : t('授权中…','Waiting…')) :
        '● '+ label(i) + (pair[i] ? t('重录',' · Retake') : t('录音',' · Record'));
      play.disabled = !!session || !pair[i];
      play.textContent = player && player.src === pair[i]?.url ? '■ '+t('停止','Stop') : '▶ '+ t('回听','Play') + (pair[i] ? ' '+pair[i].sec+'s' : '');
    }
    el('hearBoth').disabled = !!session || !pair[0] || !pair[1];
    el('hearBoth').textContent = player ? '■ '+t('停止播放','Stop') : '▶ '+t('对比播放 · 练前 → 练后','Before → After');
    el('emptyPair').disabled = !!session || !(pair[0] || pair[1]);
    for(const id of ['warmupModalGoBtn','warmupModalRefBtn']) document.getElementById(id).disabled = !!session;
  }
  function quiet() {
    stopAudio();
    draw();
    status('');
  }
  function listen(i,both=false) {
    const same = player?.src === pair[i].url;
    quiet();
    if (same) return;
    pauseLesson();
    ensureAudioSession('playback');
    const audio = player = new Audio(pair[i].url);
    status(t('正在播放 · ','Playing · ')+label(i));
    draw();
    audio.onended = () => {
      quiet();
      if (both && i===0) listen(1,true);
    };
    audio.play().catch(() => {
      if (player===audio) { quiet(); status(t('无法播放，请重录。','Playback failed. Try recording again.')); }
    });
  }
  const release = stream => stream?.getTracks().forEach(track=>track.stop());
  function stop() {
    if (!session) return;
    clearInterval(session.timer);
    if (session.wakeHeld) { session.wakeHeld = false; releaseWakeLock(); }
    if (session.rec?.state === 'recording') session.rec.stop();
    release(session.stream);
    session.stream=null;
    ensureAudioSession('playback');
    draw();
  }
  function close() {
    stop();
    session = null;
    if(pair) quiet();
  }
  async function record(i) {
    if(session) { stop(); return; }
    pauseLesson();
    stopAudio();
    const run = session = {i};
    draw();
    status(t('请允许使用麦克风。','Allow microphone access.'));
    function finish(msg) {
      clearInterval(run.timer);
      if (run.wakeHeld) { run.wakeHeld = false; releaseWakeLock(); }
      release(run.stream);
      if (session !== run) return;
      session=null;ensureAudioSession('playback');
      draw();
      status(msg);
    }
    try {
      // 统一关闭 WebRTC 3A（AGC/NS/AEC），保证练前/练后原声动态与气声对比 100% 真实无染色
      ensureAudioSession('play-and-record');
      run.stream=await getMic(false);
      if(session!==run){release(run.stream);if(!session)ensureAudioSession('playback');return}
      run.wakeHeld = true;
      holdWakeLock();
      const trackDiag = inspectInputTrack(run.stream, zh);
      const rec=run.rec=makeRecorder(run.stream), chunks=[];
      rec.ondataavailable=e=>{if(e.data.size) chunks.push(e.data);};
      rec.onerror=()=>finish(t('录音中断，请重试。','Recording interrupted.'));
      rec.onstop=()=>{
        if(session!==run) return;
        const elapsed=(performance.now()-run.start)/1000;
        if(!chunks.length || elapsed<0.5) return finish(t('录音太短，请重新唱一句。','Too short. Try again.'));
        const blob = new Blob(chunks,{type:rec.mimeType || chunks[0].type});
        if(pair[i]) URL.revokeObjectURL(pair[i].url);
        pair[i]={url:URL.createObjectURL(blob),sec:elapsed.toFixed(1)};
        const readyMsg = pair[0] && pair[1] ? t('两段已就绪，试试对比播放。','Ready to compare.') :
          i ? t('练后已录好。','After take ready.') : t('练前已录好，开始跟练吧。','Before take ready. Start practicing.');
        finish(trackDiag.warning ? `${readyMsg} ${trackDiag.warning}` : readyMsg);
      };
      rec.start();
      run.start=performance.now();
      draw();
      function tick(){
        const sec=Math.floor((performance.now()-run.start)/1000);
        const base=label(i)+t('录制中 · ',' · Recording ')+sec+' / 30 s';
        status(trackDiag.warning ? `${base} · ${trackDiag.warning}` : base);
        if(sec>=30) stop();
      }
      tick();
      run.timer=setInterval(tick,250);
    } catch(err) {
      finish(micHint(err,zh,run.stream?'encoder':'input'));
    }
  }
  function open(key,chinese) {
    close();
    zh=chinese;
    if(!pairs.has(key)) pairs.set(key,[]);
    pair=pairs.get(key);
    root.innerHTML='<div class="pairTop"><strong>'+t('练前练后对比','Compare takes')+'</strong><button type="button" id="emptyPair">'+t('清除本组','Clear pair')+'</button></div>'+
      '<p>'+t('同一句、同一调、同一距离。每段最多 30 秒，仅本页暂存，刷新即清除。','Same phrase, key and distance. Up to 30s each. Cleared on refresh.')+'</p>'+
      [0,1].map(i=>'<div class="takeRow"><button type="button" id="take'+i+'"></button><button type="button" id="hear'+i+'"></button></div>').join('')+
      '<button type="button" id="hearBoth"></button><p role="status" id="pairStatus"></p>';
    for(let i=0;i<2;i++) {
      el('take'+i).onclick=()=>record(i);
      el('hear'+i).onclick=()=>listen(i);
    }
    el('hearBoth').onclick=()=>player ? quiet() : listen(0,true);
    el('emptyPair').onclick=()=>{
      stopAudio();
      pair.forEach(clip=>URL.revokeObjectURL(clip.url));
      pair.length=0;
      quiet();
    };
    draw();
  }
  window.addEventListener('pagehide',close);
  return {open,close,quiet,isCaptureBusy:()=>Boolean(session),resetPlayback(){if(session)return false;if(pair)quiet();else stopAudio();return true}};
}
