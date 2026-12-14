// Acoustic measurements for equally spaced frames of unaccompanied singing.
// A nearest semitone is a tuning reference, never a transcription of a song.
export function noteName(m) {
  const i = Math.round(m);
  return ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'][i % 12] + (Math.floor(i / 12) - 1);
}
const median = xs => {
  const a = xs.slice().sort((x,y) => x-y);
  return (a[Math.floor((a.length-1)/2)] + a[Math.floor(a.length/2)]) / 2;
};
const mean = a => a.reduce((s,v) => s+v,0) / a.length;
const quantile = (sorted, q) => sorted[Math.floor((sorted.length-1)*q)];
const db = x => 20*Math.log10(x);
const sign = n => (n>0?'+':'') + n;
const valid = p => Number.isFinite(p?.midi) && p.midi>0 && Number.isFinite(p.t);
export const centsFrom = (midi, goal) => 100*(midi-(goal ?? Math.round(midi)));

// Reject isolated frames, keep real rests, and split on sustained changes.
// Never average different notes together just because they share a second.
export function measureTake(frames, duration, source='mic', hop=.04) {
  const spans=[];
  let segment=[];
  function finish() {
    const f=segment;
    segment=[];
    if (f.length<4 || f.at(-1).t-f[0].t+hop<.15) return;
    const notes=f.map(p=>p.midi);
    const sorted=notes.slice().sort((a,b)=>a-b);
    const start=f[0].t, end=Math.min(duration,f.at(-1).t+hop);
    const width=Math.round((quantile(sorted,.9)-quantile(sorted,.1))*100);
    const mid=median(notes);
    const part=Math.max(2,Math.floor(f.length/4));
    const drift=Math.round(100*(median(notes.slice(-part))-median(notes.slice(0,part))));
    const levels=f.map(p=>p.rms).filter(v=>v>0);
    const change=levels.length===f.length ? db(median(levels.slice(-part))/median(levels.slice(0,part))) : null;
    spans.push({start,end,mid,width,drift,change,frames:f});
  }
  for (const p of frames) {
    if (!valid(p)) {finish();continue;}
    if (segment.length) {
      const anchor=median(segment.slice(0,7).map(x=>x.midi));
      if (p.t-segment.at(-1).t>hop*1.6 || Math.abs(p.midi-anchor)>.78) finish();
    }
    segment.push(p);
  }
  finish();
  const pool=spans.flatMap(s=>s.frames);
  const peak=Math.max(0,...frames.map(p=>Number.isFinite(p.rms)?p.rms:0));
  const voiced=pool.length*hop;
  const usable=voiced>=.5 && pool.length>=8;
  const low=Math.min(...spans.map(s=>s.mid)),high=Math.max(...spans.map(s=>s.mid));
  const range=usable?noteName(low)+(noteName(low)===noteName(high)?'':' – '+noteName(high)):'—';
  return {spans,pool,source,usable,range,voiced,hop,duration,stats:{
    voicedRatio:frames.length?Math.round(pool.length/frames.length*100):0,
    peakDbfs:peak>0?Number(db(peak).toFixed(1)):null,
    durationSec:duration
  }};
}

export function buildLocalCoachReport(take,lang='zh',goal=null) {
  const zh=lang==='zh',t=(a,b)=>zh?a:b;
  const {pool,spans,usable,range,stats,voiced}=take;
  const report={
    version:2, goal, vocalRange:range, acousticStats:stats, usable,
    issues:[],hotspots:[],within:null,avgCents:null,absCents:null,
    longWidth:null,levelChange:null,held:null, rows:[],
    reference:goal===null?t('最近半音','Nearest semitone'):noteName(goal),
    primaryDrill:{id:'wakeup',name:t('先试一个轻松的长音','Try a comfortable sustained note'),steps:[
      t('关掉伴奏，找一个舒服的音，轻唱「啊」三秒。','Turn off the backing track and sustain a comfortable “ah” for three seconds.'),
      t('停一拍，再唱一次，保持麦克风距离不变。','Rest a beat and repeat at the same microphone distance.')
    ]}
  };
  report.overallScore='—';
  report.scores={pitchAccuracy:'—',throatRelaxation:t('无法测量','Unavailable'),breathSupport:'—',registerBlend:'—'};
  if (!usable) {
    report.coachSummary=t('清晰音段不足半秒，暂不判断。请检查录音音量，在安静处清唱一个长音。','Less than half a second of clear notes. Check your input and sing one sustained note without accompaniment.');
    return report;
  }
  const offsets=pool.map(p=>centsFrom(p.midi,goal));
  report.avgCents=Math.round(mean(offsets));
  report.absCents=Math.round(mean(offsets.map(Math.abs)));
  report.within=Math.round(100*offsets.filter(x=>Math.abs(x)<=25).length/offsets.length);
  report.rows=spans.map(s=>({start:s.start,end:s.end,mid:s.mid,cents:Math.round(centsFrom(s.mid,goal))}));
  const long=spans.filter(s=>s.end-s.start>=.75).sort((a,b)=>(b.end-b.start)-(a.end-a.start))[0];
  const add=(s,key,badge,title,why)=>{
    report.issues.push({key,badge,title,why,timestampSec:s.start,endSec:s.end,timestamp:s.start.toFixed(2)+'–'+s.end.toFixed(2)+' s'});
    report.hotspots.push({startSec:s.start,endSec:s.end,label:badge});
  };
  const largest=report.rows.reduce((x,y)=>Math.abs(y.cents)>Math.abs(x.cents)?y:x);
  const ref=goal===null?noteName(largest.mid):report.reference;
  const hz=(440*2**((largest.mid-69)/12)).toFixed(1);
  const deviation=sign(largest.cents)+'¢';
  const advice=goal===null
    ?t('这是与最近半音的距离。滑音或装饰音也会产生偏差。','This compares to the nearest semitone. A glide or ornament can also produce an offset.')
    :t('听完对照音再轻声模唱，比较音头和收尾。','Listen to the reference, echo it softly and compare the start and end.');
  add(largest,'pitch',t('音高核对','Pitch check'),noteName(largest.mid)+' · '+hz+' Hz',
    t('这段的中位音高相对 ','The segment median relative to ')+ref+' '+deviation+t('。 ','. ')+advice);
  if (long) {
    report.longWidth=long.width;
    report.held=+(long.end-long.start).toFixed(2);
    report.levelChange=long.change==null?null:Math.round(long.change*10)/10;
    const tail=long.change==null?'':t('，音量变化 ','. Level change ')+sign(report.levelChange)+' dB';
    const delta=sign(long.drift)+'¢';
    const listening=t('末段比起始段音高变化 ','End versus start pitch change ')+delta+tail+
      t('。收尾变轻或音高波动可能是有意处理。','. A fade or pitch movement may be intentional.');
    if (long.start===largest.start) {
      report.issues[0].why+=' '+listening;
      report.issues[0].badge=t('长音核对','Held note');
      report.hotspots[0].label=report.issues[0].badge;
    } else add(long,'hold',t('最长音段','Longest note'),noteName(long.mid)+' · '+report.held+' s',listening);
    if (Math.abs(long.drift)>=18 || Math.abs(long.change)>=5) {
      report.primaryDrill={id:'breath',name:t('保持尾音','Sustain the ending'),steps:[
        t('选中这段的音高作为对照，把最后一个元音延长两拍。','Select this note as a target and hold the last vowel for two beats.'),
        t('第一遍保持音量，第二遍轻收尾，再听两次的音高变化。','Keep the level even once, then fade on the next take. Compare the pitch changes.')
      ]};
    }
  }
  // Flag adjacent sustained pitches for listening, never infer a register from interval size.
  let jumps=0, pairs=0;
  for(let i=1;i<spans.length;i++){
    const a=spans[i-1], b=spans[i];
    if(b.start-a.end>.081 || a.end-a.start<.19 || b.end-b.start<.19) continue;
    pairs++;
    const interval=b.mid-a.mid;
    if(Math.abs(interval)<2.5) continue;
    if(++jumps<=3) add({start:Math.max(a.start,a.end-.25),end:Math.min(b.start+.25,b.end)},'jump',
      t('换声回听','Transition'), noteName(a.mid)+' → '+noteName(b.mid),
      t('音高变化 ','Pitch change ')+sign(+interval.toFixed(1))+t(' 个半音。听音色是否突然改变，正常旋律跳进也会被标出。',' semitones. Listen for a tone change. Melodic leaps can also trigger this.'));
  }
  report.overallScore=report.within;
  report.scores.pitchAccuracy=report.absCents+'¢';
  report.scores.breathSupport=report.levelChange==null?t('需长音','Hold a note'):sign(report.levelChange)+' dB';
  report.scores.registerBlend=pairs?jumps+t(' 处',' jumps'):t('需连唱','Link notes');
  const mode=goal===null
    ?t('按最近半音比较，无法判断是否唱对原曲。','Nearest-semitone mode cannot verify the original melody.')
    :t('所有音段都与 '+report.reference+' 比较，适合单音模唱。','All segments are compared with '+report.reference+' for single-note practice.');
  report.coachSummary=mode+' '+t('共识别 '+spans.length+' 个音段，有效时长 '+voiced.toFixed(2)+' 秒。','Detected '+spans.length+' notes over '+voiced.toFixed(2)+' voiced seconds.')+
    (long?'':t(' 没有超过 0.75 秒的连续音段，暂不分析长音。',' No 0.75 s sustained note to analyze.'));
  report.coachSummary+=t(' 录音无法确定喉位。长音首尾音量差受麦距和力度影响，不能直接判断气息支撑。连唱时标出约 3 个半音以上的跳变，供回听换声，不代表破音。',' Audio cannot establish larynx position. Level changes depend on mic distance and dynamics. Jumps of about 3 semitones or more are listening cues, not confirmed breaks.');
  if (goal!==null&&Math.abs(largest.cents)>25) {
    report.primaryDrill={id:'nose',name:t('听音与模唱','Listen and match'),steps:[
      t('先听 '+ref+'，停一拍，用「嗯」模唱两秒。','Listen to '+ref+', wait one beat and hum it for two seconds.'),
      t('再唱「啊」，比较两遍的平均绝对偏差，数值越小越接近目标。','Repeat on “ah”. Smaller mean absolute offsets are closer to the target.')
    ]};
  }
  return report;
}

// Analyze the decoded recording on a uniform 40 ms grid, independent of UI frame rate.
// Use a 1024-sample power-of-two window at approx. 16 kHz for the existing FFT/YIN.
export function scanRecording(audio, detector) {
  const sr=audio.sampleRate, stride=Math.max(1,Math.round(sr/16000));
  const len=Math.min(audio.length,Math.floor(30*sr)), size=1024, step=Math.round(sr*.04);
  const mono=new Float32Array(Math.floor(len/stride));
  let channel=audio.getChannelData(0), best=-1;
  for(let ch=0;ch<audio.numberOfChannels;ch++) {
    const data=audio.getChannelData(ch);
    let power=0;
    for(let i=0;i<len;i+=5) power+=data[i]**2;
    if(power>best){best=power;channel=data;}
  }
  for(let i=0;i<mono.length;i++) {
    let sum=0;
    for(let j=0;j<stride;j++) sum+=channel[i*stride+j];
    mono[i]=sum/stride;
  }
  const frames=[];
  for(let i=0;i+size*stride<=len;i+=step) {
    const start=Math.floor(i/stride);
    const a=mono.subarray(start,start+size);
    const {freq,clarity}=detector(a,sr/stride,{minFreq:59,maxFreq:2200,minRms:.0015,threshold:.16});
    let power=0;
    for(let j=i;j<i+size*stride;j++) power+=channel[j]**2;
    const rms=Math.sqrt(power/(size*stride));
    const midi=freq>0 && clarity>=.8?69+12*Math.log2(freq/440):-1;
    frames.push({t:i/sr,midi,rms});
  }
  const levels=frames.map(p=>p.rms).sort((a,b)=>a-b);
  const floor=Math.max(.0015,(quantile(levels,.9)||0)*.025);
  frames.forEach(p=>{if(p.rms<floor)p.midi=-1;});
  return frames;
}
