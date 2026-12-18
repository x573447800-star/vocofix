// Shared by the in-app check and the standalone QR link. No microphone request until Start.
import { extractVoiceSourceFeatures } from './vocal-acoustics.js?v=142';
export function mountVoiceCheck(host, dialog=null) {
 host.replaceChildren();
 const root=host.attachShadow({mode:'open'});
 root.innerHTML=`<style>

*{box-sizing:border-box}
[hidden]{display:none!important}
:host{display:block;color-scheme:dark;--ice:#74edda;--muted:#bcbad3;--line:#ffffff1c;--shade:#24223c}
.page{background:radial-gradient(ellipse 90% 620px at 44% -80px,#312358,transparent),#100e20;color:#faf9ff;font:16px/1.52 system-ui,-apple-system,"PingFang SC",sans-serif;margin:0 auto;max-width:560px;padding:calc(12px + env(safe-area-inset-top)) 18px calc(26px + env(safe-area-inset-bottom));min-height:100svh}
button,a,label{font:inherit;color:inherit;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent}
button{background:#ffffff0d;border:0;padding:10px 14px;min-height:44px;float:none;border-radius:14px;font-size:.94rem}
button:disabled{opacity:.58}
button:active{transform:scale(.98)}
button:focus-visible,summary:focus-visible{outline:2px solid var(--ice)}
#top,.between,.logo,.start,.pills,.reviewRow{display:flex;align-items:center}
#top,.between{justify-content:space-between;gap:10px}
#top{min-height:44px;margin-bottom:14px}
#top button{background:none;color:#d4cbee;padding:6px 0 6px 10px;font-size:.9rem}
.logo{font-weight:750;font-size:1.25rem;letter-spacing:-.8px;gap:9px}
.logo svg{width:31px;height:31px}
.privacy,.muted,#test p,.score p,.tip{color:var(--muted)}
.privacy{font-size:.84rem;display:flex;align-items:center;gap:5px}
#test h1,#score h1{font-size:clamp(1.65rem,7vw,2rem);line-height:1.25;letter-spacing:-.035em;margin:0 0 9px;font-weight:720}
#test p,#score p{font-size:1rem;line-height:1.5;margin:0}
#intro{text-align:center;padding-top:10px}
#ringWrap{position:relative;height:clamp(155px,26svh,245px);margin:6px auto;display:grid;place-items:center;isolation:isolate}
#surface{position:absolute;width:100%;height:100%;inset:0;z-index:-1}
.dial{height:78%;aspect-ratio:1;position:absolute;display:grid;place-items:center;background:#17152bce;border-radius:50%;box-shadow:0 0 45px #997afe21,inset 0 0 20px #9085fb1c}
.dial svg{position:absolute;width:100%;height:100%;transform:rotate(-90deg);inset:0}
#count{font-weight:650;font-size:clamp(2.45rem,6.8svh,3.6rem);font-variant-numeric:tabular-nums;letter-spacing:-.04em;line-height:1}
.dial div{text-align:center;display:grid;gap:5px}
#unit{font-size:.85rem;color:#d3cfed}
#test .start,.start{width:100%;justify-content:center;gap:10px;font-size:1.1rem;font-weight:680;border-radius:17px;min-height:56px;box-shadow:0 6px 24px #8f55ff29;background:linear-gradient(108deg,#6452ed,#8a42da 52%,#c33991);color:#fff}
#road{padding:12px 0 17px;display:grid;gap:1px}
.task{display:flex;align-items:center;gap:13px;padding:9px 3px;border-bottom:1px solid var(--line);min-height:49px}
.task:last-child{border:0}
.task svg{width:23px;height:23px;flex-shrink:0}
.task span{font-size:.92rem;color:#c6c1db;margin-left:auto;text-align:right}
.task strong{white-space:nowrap;font-weight:600}
#test .hint{font-size:.86rem;text-align:center;margin:11px auto 0}
#test #error{color:#ffb2b9;margin:10px 0;text-align:center}
#live{text-align:center}
#progress{display:flex;gap:6px;margin:12px 0 26px}
#progress i{flex:1;height:5px;border-radius:5px;background:linear-gradient(90deg,var(--ice) var(--done,0%),#ffffff21 var(--done,0%))}
#liveTag{color:var(--ice);font-weight:600}
#test #cue{font-size:clamp(2rem,9vw,3rem);margin:13px auto 8px}
#test #subcue{min-height:3em;color:#efeaff}
.pills{justify-content:center;gap:7px;margin:12px auto 20px;min-height:53px}
.pills span{background:#ffffff0c;color:#b7b1cf;border-radius:14px;padding:10px 14px;font-size:1.18rem;font-weight:bold}
.pills .active{background:var(--ice);color:#102728}
#test #next{min-height:48px;font-size:.94rem}
#meter{display:flex;gap:4px;justify-content:center;align-items:center;margin:6px 0 16px}
#meter i{width:11px;height:6px;border-radius:3px;background:#ffffff20}
#meter i.hot{background:var(--ice)}
#abort{padding:10px 24px;color:#ffccd8;margin-top:15px}
#test.running #ringWrap{height:clamp(136px,24svh,240px)}
#score{padding:0;margin:0;background:none;border:none}
#score .lead{padding:17px 18px;background:linear-gradient(125deg,#34265d,#212341);border:1px solid #8a75dc55;border-radius:20px;margin:14px 0}
#score .lead strong{color:var(--ice);font-size:.95rem}
#score .lead p{color:#fff;margin-top:6px}
#score audio{width:100%;margin:12px 0 4px;height:44px}
#score .save{color:var(--ice);text-decoration:none;font-size:.9rem;white-space:nowrap}
#score article,#review article{border-top:1px solid var(--line);padding:13px 0}
#score article p{font-size:.94rem;color:#cac5dd;margin-top:5px}
#score article span{font-weight:590}
#score article strong{font-weight:600;color:#a8e8f5;font-size:.93rem;text-align:right}
#score article .dim{color:#bab5d2}
#score .play,#review .play{color:#cdc3ff;background:#ffffff0d;font-size:.88rem;min-width:74px;white-space:nowrap;flex-shrink:0;padding:5px 9px}
#score details,#review{margin:6px 0 14px}
summary{color:#d9ceff;padding:13px 0;cursor:pointer}
#score .tip,#test .tip{font-size:.85rem;color:#bdb6d7;margin:12px 0}
#teacher header button{float:none}
#teacher #deck .row label{background:#363251}
#review{padding:0 12px;background:#201e36;border-radius:15px}
.reviewRow{gap:6px;margin-top:9px}
.reviewRow button{flex:1;padding:6px}
.reviewRow button[aria-pressed=true]{background:#72ebd8;color:#13241f}
#review p{font-size:.93rem;color:#d5cfe9}
#teacher button:disabled{pointer-events:none}
@media(max-width:365px){.page{padding-inline:12px}.task{gap:8px}.task span{font-size:.85rem}.pills span{padding:9px 12px}}
@media(max-height:700px){#ringWrap{height:138px}.task{padding-block:6px;min-height:39px}#top{margin-bottom:5px}#intro{padding-top:4px}#progress{margin-bottom:10px}#road{padding-block:5px 10px}}

#back{min-height:44px;color:inherit;text-decoration:none}
#back:focus-visible{outline:2px solid var(--ice)}
@media(max-height:820px){#ringWrap{height:clamp(138px,21svh,170px)}.task{min-height:43px;padding-block:6px}#road{padding:5px 0 10px}#top{margin-bottom:4px}#intro{padding-top:4px}}</style><div class="page">
<div id="top"><a id="back" href="./?v=140#diag" aria-label="返回 VocoFix 声音分析" class="logo"><svg aria-hidden="true" style="width:18px;height:24px" viewBox="0 0 18 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"><path d="M13 4 5 12l8 8"/></svg><svg viewBox="0 0 34 34" aria-hidden="true" fill="none" stroke-width="3.2" stroke-linecap="round"><rect width="34" height="34" rx="10" fill="#fbf8ff"/><path stroke="#27b9ca" d="M7 14v6"/><path stroke="#5891fa" d="M12 10v14"/><path stroke="#884dfa" d="M17 6v22"/><path stroke="#e15ba3" d="M22 11v12"/><path stroke="#f59f64" d="M27 14v6"/></svg>VocoFix</a>
<span class="privacy">本机分析</span></div>
<main id="test">
<div id="intro"><h1>30 秒声音体检</h1><p>跟着提示唱五小段，结束自动出报告</p></div>
<div id="live" hidden><div id="progress"><i></i><i></i><i></i><i></i><i></i></div><div id="liveTag"></div>
<div aria-live="polite" aria-atomic="true"><h1 id="cue"></h1><p id="subcue"></p></div></div>
<div id="ringWrap"><canvas id="surface" aria-hidden="true"></canvas><div class="dial">
<svg viewBox="0 0 120 120" aria-hidden="true"><defs><linearGradient id="paint"><stop stop-color="#68e6dd"/><stop offset=".55" stop-color="#9582ff"/><stop offset="1" stop-color="#fd81c2"/></linearGradient></defs><circle r="58" cx="60" cy="60" fill="none" stroke="#ffffff15" stroke-width="2"/><circle r="58" cx="60" cy="60" fill="none" stroke="url(#paint)" stroke-width="2.5" pathLength="100" id="arc" stroke-linecap="round" stroke-dasharray="100 100"/></svg><div><span id="count">30</span><span id="unit">秒</span></div></div></div>
<div id="ready">
<div id="road"></div>
<button class="start" id="start"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 11a7 7 0 0 0 14 0m-7 7v4"/></svg><span id="startLabel">开始体检</span></button>
<p class="hint">建议戴耳机，保持麦距。录音仅在本机分析。</p>
</div>
<div id="during" hidden style="text-align:center"><div id="meter" aria-label="麦克风音量"></div><div class="pills" id="beats"></div><p id="next"></p><button id="abort">取消体检</button></div>
<p id="error" role="alert"></p>
</main>
<section id="score" hidden>
<div class="between"><h1>本次声音报告</h1><a class="save" id="wav" download>保存录音</a></div>
<div class="lead"><strong id="priority"></strong><p id="advice"></p></div>
<div id="summaryCards"></div>
<details id="detailPanel"><summary>更多观察 · 稳定性、起音、颤音等</summary><div id="moreCards"></div></details>
<audio id="listen" controls playsinline></audio>
<p id="compare" hidden></p>
<p class="tip">仅供练习参考。手机录音无法直接判断喉位、气息支撑或共鸣位置。</p>

<button id="again" class="start">再测一次</button>
</section>

</div>`;
 const scrollTop=()=>{(dialog||window).scrollTo(0,0)};
 if(dialog){
   root.getElementById('back').onclick=e=>{e.preventDefault();dialog.close()};
   dialog.addEventListener('close',()=>{cancelCheck();$('listen').pause()});
 }
const Y=(()=>{// 混合声学前端引擎：FFT 谐波乘积谱 (HPS) 定八度 + YIN 亚采样精确测频 + 帧级声谱特征（HNR 漏气度 / 挤压高频比 / 频谱质心）

function computeMagnitudeSpectrum(samples) {
  const N = samples.length;
  const re = new Float32Array(N);
  const im = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const win = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (N - 1)));
    re[i] = samples[i] * win;
  }
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  for (let len = 2; len <= N; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wLenRe = Math.cos(ang);
    const wLenIm = Math.sin(ang);
    for (let i = 0; i < N; i += len) {
      let wRe = 1;
      let wIm = 0;
      const half = len >> 1;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm;
        const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nextWRe = wRe * wLenRe - wIm * wLenIm;
        wIm = wRe * wLenIm + wIm * wLenRe;
        wRe = nextWRe;
      }
    }
  }
  const mags = new Float32Array(N / 2);
  for (let i = 0; i < N / 2; i++) mags[i] = Math.hypot(re[i], im[i]);
  return mags;
}

function estimateCoarsePitchHPS(mags, N, sampleRate, minFreq, maxFreq) {
  const binHz = sampleRate / N;
  const minBin = Math.max(2, Math.floor(minFreq / binHz));
  const maxBin = Math.min(Math.floor(N / 8) - 1, Math.ceil(maxFreq / binHz));
  if (maxBin <= minBin) return -1;

  const peakAt = (idx) => {
    const a = mags[Math.max(0, idx - 1)] || 0;
    const b = mags[idx] || 0;
    const c = mags[Math.min(mags.length - 1, idx + 1)] || 0;
    return Math.max(a, b, c);
  };

  const sampleMags = [];
  let maxMag = 1e-6;
  for (let k = minBin; k <= Math.min(mags.length - 1, maxBin * 2); k++) {
    if (k <= maxBin) sampleMags.push(mags[k]);
    if (mags[k] > maxMag) maxMag = mags[k];
  }
  sampleMags.sort((a, b) => a - b);
  const medianNoise = Math.max(1e-6, sampleMags[Math.floor(sampleMags.length * 0.5)] || 1e-6);

  let bestBin = -1;
  let bestScore = -1;
  const eps = 1e-6;
  for (let k = minBin; k <= maxBin; k++) {
    const m1 = peakAt(k);
    if (m1 < medianNoise * 6.0 || m1 < maxMag * 0.035) continue;
    const m2 = peakAt(k * 2);
    const m3 = peakAt(k * 3);
    const m4 = peakAt(k * 4);
    const score =
      Math.log(m1 + eps) * 1.15 +
      Math.log(m2 + eps) * 1.0 +
      Math.log(m3 + eps) * 0.8 +
      Math.log(m4 + eps) * 0.5;
    if (score > bestScore) {
      bestScore = score;
      bestBin = k;
    }
  }
  if (bestBin < 0) return -1;

  const halfBin = Math.round(bestBin / 2);
  if (halfBin >= minBin) {
    const mHalf1 = peakAt(halfBin);
    const mHalf3 = peakAt(halfBin * 3);
    const mBest1 = peakAt(bestBin);
    const n1 = peakAt(Math.round(bestBin * 0.75));
    const n2 = peakAt(Math.round(bestBin * 1.25));
    const localNoise = Math.max(1e-6, (n1 + n2) / 2);
    const hasStrongSub = mHalf1 > mBest1 * 0.16 && mHalf1 > localNoise * 4.0;
    const hasSubAndOdd3 =
      mHalf1 > mBest1 * 0.06 &&
      mHalf3 > mBest1 * 0.08 &&
      mHalf3 > localNoise * 3.5;
    if (hasStrongSub || hasSubAndOdd3) {
      bestBin = halfBin;
    }
  }
  return bestBin * binHz;
}

// 基于已计算的 FFT 幅度谱提取真实声乐频谱物理特征（HNR 谐噪比、挤压刺耳比、频谱质心）
function extractSpectralFeatures(mags, N, sampleRate, f0) {
  const binHz = sampleRate / N;
  const maxBin = Math.min(mags.length - 1, Math.floor(5000 / binHz));
  const minBin = Math.max(1, Math.floor(80 / binHz));

  let totalPower = 1e-12;
  let weightedFreqSum = 0;
  let totalMagSum = 1e-9;

  // 能量分区：基频暖度区 (100–950Hz) vs 挤压刺耳区 (2200–4500Hz) vs 气声高频噪声区 (3500–5500Hz)
  let lowWarmPower = 1e-12;
  let harshBandPower = 1e-12;
  let airNoisePower = 1e-12;

  const airMaxBin = Math.min(mags.length - 1, Math.floor(5500 / binHz));
  for (let k = minBin; k <= airMaxBin; k++) {
    const hz = k * binHz;
    const mag = mags[k];
    const p = mag * mag;
    if (k <= maxBin) {
      totalPower += p;
      weightedFreqSum += hz * mag;
      totalMagSum += mag;
    }
    if (hz >= 100 && hz <= 950) lowWarmPower += p;
    if (hz >= 2200 && hz <= 4500) harshBandPower += p;
    if (hz >= 3500 && hz <= 5500) airNoisePower += p;
  }

  // 计算谐波能量（f0 及前 7 次谐波周围 ±2 bin 视为谐波能量，其余为非谐波/气声噪声能量）
  const isHarmonicBin = new Uint8Array(maxBin + 1);
  if (f0 > 60) {
    for (let h = 1; h <= 36; h++) {
      const center = Math.round((f0 * h) / binHz);
      if (center > maxBin) break;
      const bw = Math.max(1, Math.min(3, Math.round((f0 * 0.045) / binHz)));
      for (let b = Math.max(minBin, center - bw); b <= Math.min(maxBin, center + bw); b++) {
        isHarmonicBin[b] = 1;
      }
    }
  }

  let harmonicPower = 1e-12;
  let noisePower = 1e-12;
  for (let k = minBin; k <= maxBin; k++) {
    const p = mags[k] * mags[k];
    if (isHarmonicBin[k]) harmonicPower += p;
    else noisePower += p;
  }

  const hnrDb = Number(Math.max(-4, Math.min(30, 10 * Math.log10(harmonicPower / noisePower))).toFixed(2));
  const harshDb = Number(Math.max(-36, Math.min(12, 10 * Math.log10(harshBandPower / lowWarmPower))).toFixed(2));
  const airRatioDb = Number(Math.max(-40, Math.min(6, 10 * Math.log10(airNoisePower / totalPower))).toFixed(2));
  const centroidHz = Math.round(weightedFreqSum / totalMagSum);

  return { hnrDb, harshDb, airRatioDb, centroidHz };
}

function detectPitchYIN(buffer, sampleRate, options = {}) {
  const minFreq = options.minFreq ?? 75;
  const maxFreq = options.maxFreq ?? 1000;
  const threshold = options.threshold ?? 0.20;
  const minRms = options.minRms ?? 0.006;

  const size = buffer.length;
  const filtered = new Float32Array(size);
  const rc = 1 / (2 * Math.PI * 60);
  const dt = 1 / sampleRate;
  const alpha = rc / (rc + dt);
  filtered[0] = buffer[0];
  let rmsSum = filtered[0] * filtered[0];
  for (let i = 1; i < size; i++) {
    filtered[i] = alpha * (filtered[i - 1] + buffer[i] - buffer[i - 1]);
    rmsSum += filtered[i] * filtered[i];
  }
  const rms = Math.sqrt(rmsSum / size);
  if (rms < minRms) {
    return { freq: -1, rms, clarity: 0, hnrDb: null, harshDb: null, airRatioDb: null, centroidHz: 0 };
  }

  const halfSize = Math.floor(size / 2);
  const absMinTau = Math.max(2, Math.floor(sampleRate / maxFreq));
  const absMaxTau = Math.min(halfSize - 1, Math.floor(sampleRate / minFreq));
  if (absMaxTau <= absMinTau) {
    return { freq: -1, rms, clarity: 0, hnrDb: null, harshDb: null, airRatioDb: null, centroidHz: 0 };
  }

  // 计算一次 FFT，同时服务于 HPS 定八度与声学频谱特征提取（零重复开销）
  const isPow2 = (size & (size - 1)) === 0;
  const mags = isPow2 ? computeMagnitudeSpectrum(filtered) : null;
  const hpsFreq = mags ? estimateCoarsePitchHPS(mags, size, sampleRate, minFreq, maxFreq) : -1;

  const rawDiff = new Float32Array(absMaxTau + 1);
  const yinBuffer = new Float32Array(absMaxTau + 1);
  const startOffset = 32;
  const windowLen = halfSize - startOffset;

  for (let tau = 1; tau <= absMaxTau; tau++) {
    let sum = 0;
    for (let i = startOffset; i < startOffset + windowLen; i++) {
      const delta = filtered[i] - filtered[i + tau];
      sum += delta * delta;
    }
    rawDiff[tau] = sum;
  }

  yinBuffer[0] = 1;
  let runningSum = 0;
  for (let tau = 1; tau <= absMaxTau; tau++) {
    runningSum += rawDiff[tau];
    yinBuffer[tau] = runningSum > 0 ? (rawDiff[tau] * tau) / runningSum : 1;
  }

  let tauEstimate = -1;
  if (hpsFreq > 0) {
    const loTau = Math.max(absMinTau, Math.floor(sampleRate / (hpsFreq * 1.14)));
    const hiTau = Math.min(absMaxTau - 1, Math.ceil(sampleRate / (hpsFreq * 0.88)));
    let bestVal = 1;
    let bestT = -1;
    for (let t = loTau; t <= hiTau; t++) {
      if (yinBuffer[t] < bestVal) {
        bestVal = yinBuffer[t];
        bestT = t;
      }
    }
    if (bestT !== -1 && bestVal < 0.42) {
      tauEstimate = bestT;
    }
  }

  if (tauEstimate === -1) {
    for (let tau = absMinTau; tau < absMaxTau; tau++) {
      if (yinBuffer[tau] < threshold) {
        while (tau + 1 < absMaxTau && yinBuffer[tau + 1] < yinBuffer[tau]) tau++;
        tauEstimate = tau;
        break;
      }
    }
  }

  if (tauEstimate === -1) {
    return { freq: -1, rms, clarity: 0, hnrDb: null, harshDb: null, airRatioDb: null, centroidHz: 0 };
  }

  while (tauEstimate > absMinTau && rawDiff[tauEstimate - 1] < rawDiff[tauEstimate]) tauEstimate--;
  while (tauEstimate + 1 < absMaxTau && rawDiff[tauEstimate + 1] < rawDiff[tauEstimate]) tauEstimate++;

  let betterTau = tauEstimate;
  if (tauEstimate > 1 && tauEstimate < absMaxTau) {
    const s0 = rawDiff[tauEstimate - 1];
    const s1 = rawDiff[tauEstimate];
    const s2 = rawDiff[tauEstimate + 1];
    const denom = 2 * (2 * s1 - s2 - s0);
    if (Math.abs(denom) > 1e-12) {
      const shift = (s2 - s0) / denom;
      if (Math.abs(shift) <= 1) {
        betterTau = tauEstimate + shift;
      }
    }
  }

  const clarity = Math.max(0, Math.min(1, 1 - yinBuffer[tauEstimate]));
  const freq = sampleRate / betterTau;
  if (freq < minFreq || freq > maxFreq) {
    return { freq: -1, rms, clarity: 0, hnrDb: null, harshDb: null, airRatioDb: null, centroidHz: 0 };
  }

  const spectral = mags
    ? extractSpectralFeatures(mags, size, sampleRate, freq)
    : { hnrDb: null, harshDb: null, airRatioDb: null, centroidHz: 0 };
  const voiceSrc = mags
    ? extractVoiceSourceFeatures(mags, size, sampleRate, freq, filtered)
    : { h1h2Db: null, singersFormantDb: null, sfFocusDb: null, spectralTiltDb: null, f1: null, f2: null, f3: null };

  return { freq, rms, clarity, ...spectral, ...voiceSrc };
}

function medianFilterMidi(recentMidis) {
  const valid = recentMidis.filter((v) => v > 0);
  if (!valid.length) return -1;
  valid.sort((a, b) => a - b);
  return valid[Math.floor(valid.length / 2)];
}

return {detectPitchYIN}})();
const C=(()=>{// VocoFix v129 — 真实分音符段 DSP 声学显微镜 + 0-100 无水分声乐 4 维引擎（完全兼容 v128 测量契约，并输出供 Gemini 联合听音的声学体检单）

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

function noteName(m) {
  const i = Math.round(m);
  return NOTE_NAMES[((i % 12) + 12) % 12] + (Math.floor(i / 12) - 1);
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const median = (xs) => {
  if (!xs.length) return 0;
  const a = xs.slice().sort((x, y) => x - y);
  return (a[Math.floor((a.length - 1) / 2)] + a[Math.floor(a.length / 2)]) / 2;
};
const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
const quantile = (sorted, q) => sorted[clamp(Math.floor((sorted.length - 1) * q), 0, Math.max(0, sorted.length - 1))] ?? 0;
const db = (x) => 20 * Math.log10(x);
const sign = (n) => (n > 0 ? '+' : '') + n;
const valid = (p) => Number.isFinite(p?.midi) && p.midi > 0 && Number.isFinite(p.t);
const centsFrom = (midi, goal) => 100 * (midi - (goal ?? Math.round(midi)));

function fmtSec(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem < 10 ? '0' : ''}${rem.toFixed(1)}`;
}

// 1. 过滤孤立毛刺、保留真实停顿，按稳态音符段切分（绝不按 1 秒硬求平均）
function measureTake(frames, duration, source = 'mic', hop = 0.04) {
  const spans = [];
  let segment = [];

  function finish() {
    const f = segment;
    segment = [];
    if (f.length < 4 || f.at(-1).t - f[0].t + hop < 0.15) return;
    const notes = f.map((p) => p.midi);
    const sorted = notes.slice().sort((a, b) => a - b);
    const start = f[0].t;
    const end = Math.min(duration, f.at(-1).t + hop);
    const width = Math.round((quantile(sorted, 0.9) - quantile(sorted, 0.1)) * 100);
    const mid = median(notes);
    const part = Math.max(2, Math.floor(f.length / 4));
    const drift = Math.round(100 * (median(notes.slice(-part)) - median(notes.slice(0, part))));
    const levels = f.map((p) => p.rms).filter((v) => v > 0);
    const change = levels.length === f.length ? db(median(levels.slice(-part)) / median(levels.slice(0, part))) : null;

    const hnrs = f.map((p) => p.hnrDb).filter((v) => Number.isFinite(v));
    const harshes = f.map((p) => p.harshDb).filter((v) => Number.isFinite(v));
    const clarities = f.map((p) => p.clarity).filter((v) => Number.isFinite(v));

    spans.push({
      start,
      end,
      mid,
      width,
      drift,
      change,
      avgHnrDb: hnrs.length ? Number(median(hnrs).toFixed(1)) : null,
      avgHarshDb: harshes.length ? Number(median(harshes).toFixed(1)) : null,
      avgClarity: clarities.length ? Number(mean(clarities).toFixed(2)) : 0.85,
      frames: f,
    });
  }

  for (const p of frames) {
    if (!valid(p)) {
      finish();
      continue;
    }
    if (segment.length) {
      const anchor = median(segment.slice(0, 7).map((x) => x.midi));
      if (p.t - segment.at(-1).t > hop * 1.6 || Math.abs(p.midi - anchor) > 0.78) finish();
    }
    segment.push(p);
  }
  finish();

  const pool = spans.flatMap((s) => s.frames);
  const peak = Math.max(0, ...frames.map((p) => (Number.isFinite(p.rms) ? p.rms : 0)));
  const voiced = pool.length * hop;
  const usable = voiced >= 0.5 && pool.length >= 8;
  const low = spans.length ? Math.min(...spans.map((s) => s.mid)) : 0;
  const high = spans.length ? Math.max(...spans.map((s) => s.mid)) : 0;
  const range = usable ? noteName(low) + (noteName(low) === noteName(high) ? '' : ' – ' + noteName(high)) : '—';

  const hnrSpans = spans.filter((s) => Number.isFinite(s.avgHnrDb));
  const harshSpans = spans.filter((s) => Number.isFinite(s.avgHarshDb));
  const avgHnrDb = hnrSpans.length ? Number(mean(hnrSpans.map((s) => s.avgHnrDb)).toFixed(1)) : null;
  const avgHarshDb = harshSpans.length ? Number(mean(harshSpans.map((s) => s.avgHarshDb)).toFixed(1)) : null;

  return {
    spans,
    pool,
    source,
    usable,
    range,
    voiced,
    hop,
    duration,
    avgHnrDb,
    avgHarshDb,
    stats: {
      voicedRatio: frames.length ? Math.round((pool.length / frames.length) * 100) : 0,
      peakDbfs: peak > 0 ? Number(db(peak).toFixed(1)) : null,
      avgHnrDb,
      avgHarshDb,
      durationSec: duration,
    },
  };
}

// 2. 构建无水分 0-100 真实声学显微镜报告 + 供云端 Gemini 联合听音的声学体检单
function buildLocalCoachReport(take, lang='zh', goal=null, melody=null) {
  const zh = String(lang || '').toLowerCase().startsWith('zh');
  const t = (a, b) => (zh ? a : b);
  const { pool = [], spans = [], usable = false, range = '—', stats = {}, voiced = 0, avgHnrDb = null, avgHarshDb = null } = take || {};

  const report = {
    version: 4,
    mode: 'dsp-microscope',
    goal,
    vocalRange: range,
    acousticStats: stats,
    usable,
    issues: [],
    hotspots: [],
    within: null,
    avgCents: null,
    absCents: null,
    longWidth: null,
    levelChange: null,
    held: null,
    rows: [],
    acousticDigest: null,
    reference: goal === null ? t('最近半音', 'Nearest semitone') : noteName(goal),
    overallScore: '—',
    scores: { pitchAccuracy: '—', throatRelaxation: '—', breathSupport: '—', registerBlend: '—' },
    primaryDrill: {
      id: 'wakeup',
      name: t('先试一个轻松的长音', 'Try a comfortable sustained note'),
      targetIssue: t('有效人声信号不足', 'Insufficient vocal signal'),
      steps: [
        t('关掉伴奏，找一个舒服的音，轻唱「啊」三秒。', 'Turn off the backing track and sustain a comfortable “ah” for three seconds.'),
        t('停一拍，再唱一次，保持麦克风距离不变。', 'Rest a beat and repeat at the same microphone distance.'),
      ],
    },
  };

  if (!usable) {
    report.coachSummary = t(
      '清晰人声不足半秒，暂无法诊断。请关闭背景伴奏，靠近麦克风清唱 5–20 秒。',
      'Less than half a second of clear vocal signal. Turn off backing tracks and sing 5–20s closer to the mic.'
    );
    return report;
  }

  const useMelody = goal===null && !!melody?.spans?.length;
  const shift = useMelody ? melody.spans[0].start-spans[0].start : 0;
  const target = p => useMelody ? melody.spans.find(s=>s.start<=p.t+shift && p.t+shift<s.end)?.mid : goal??Math.round(p.midi);
  report.reference = useMelody?t('示范旋律','Guide melody'):report.reference;
  report.rows = spans.map(s=>{
    const refs=s.frames.map(target).filter(Number.isFinite);
    const ref=refs.length?median(refs):null;
    return {start:s.start,end:s.end,mid:s.mid,ref,cents:ref===null?null:Math.round(100*(s.mid-ref)),avgHnrDb:s.avgHnrDb,avgHarshDb:s.avgHarshDb};
  });
  const offsets=pool.filter(p=>Number.isFinite(target(p))).map(p=>100*(p.midi-target(p)));
  const coverage=offsets.length/pool.length;
  const matched = offsets.length * take.hop;
  const enough = matched>=1 && coverage>=.5 && stats.voicedRatio>=10;
  report.comparable= enough;
  if(enough){
    report.avgCents=Math.round(mean(offsets));
    report.absCents=Math.round(mean(offsets.map(Math.abs)));
    report.within=Math.round(100*offsets.filter(c=>Math.abs(c)<=25).length/offsets.length);
    report.overallScore=report.scores.pitchAccuracy=report.within;
  }
  const held=spans.filter(s=>s.end-s.start>=1).sort((a,b)=>(b.end-b.start)-(a.end-a.start))[0];
  const leaps=spans.slice(1).map((b,i)=>({a:spans[i],b})).filter(({a,b})=>b.start-a.end<=.081 && Math.abs(a.mid-b.mid)>=2.5 && Math.min(a.end-a.start,b.end-b.start)>=.19);
  report.held=held?+(held.end-held.start).toFixed(1):null;
  report.longWidth=held?.width??null;
  report.levelChange=held?.change==null?null:+held.change.toFixed(1);
  report.leaps=leaps.length;
  const add = (s,key,badge,title,why) => {
    report.issues.push({
      key,
      badge,
      title,
      why,
      timestampSec: Number(s.start.toFixed(2)),
      endSec: Number(s.end.toFixed(2)),
      timestamp: fmtSec(s.start),
    });
    report.hotspots.push({ startSec: s.start, endSec: s.end, label: badge });
  };

  const row=report.rows.filter(r=>r.cents!==null).sort((a,b)=>Math.abs(b.cents)-Math.abs(a.cents))[0];
  if(row && enough){
    add(row,'pitch',t('音高回听','Pitch check'),noteName(row.mid)+' · '+sign(row.cents)+'¢',
        t('本段相对 '+noteName(row.ref)+' 的中位偏差。先听目标音，再唱同一句。','Median offset from '+noteName(row.ref)+'. Listen first and repeat.'));
  }
  if(held)add(held,'hold',t('长音','Sustain'),report.held+' s · '+held.width+'¢',
    t('中间 80% 音高跨度。对比起音和尾音，颤音也会扩大跨度。','Middle 80% pitch spread. Compare onset and release. Vibrato increases this value.'));
  for(const {a,b} of leaps.slice(0,2))add({start:a.end-.18,end:b.start+.18},'jump',t('跳进','Leap'),noteName(a.mid)+' → '+noteName(b.mid),
    t('回听音与音之间是否连贯。跳进不代表发生换声。','Listen for continuity. A leap alone does not establish a register change.'));
  const context=useMelody?t('按首个稳定音对齐示范，请保持相同速度。','Aligned at the first stable note. Match the guide tempo.'):
    goal===null?t('自由演唱仅比较最近半音，不能判断是否唱对原曲。','Free mode checks the nearest semitone only, not the song melody.'):
    t('整段按单一目标音 '+report.reference+' 计算。','Compared with one target note, '+report.reference+'.');
  report.coachSummary=context+' '+(enough?t('可比 '+matched.toFixed(1)+' 秒，平均绝对偏差 '+report.absCents+'¢。','Compared '+matched.toFixed(1)+' s, mean absolute deviation '+report.absCents+'¢.'):
    t('可比片段不足，请清唱 5–20 秒再试。','Insufficient overlap. Try 5–20 seconds of solo voice.'))+' '+
    t('仅凭这些数据无法判断喉位、气息支撑或换声质量。','These measures cannot determine larynx position, breath support or register quality.');
  if(enough)report.primaryDrill={id:'wakeup',name:t('复唱与对比','Repeat and compare'),steps:[
    t('回听标记处，轻声哼唱同一乐句。','Replay the marked section and hum it gently.'),
    t('保持相同速度再录一次，对比音高曲线。','Record at the same tempo and compare pitch traces.')]};

  report.acousticDigest = {
    durationSec: Number((take.duration || 0).toFixed(1)),
    voicedSec: Number(voiced.toFixed(2)),
    vocalRange: range,
    reference: report.reference,
    inTunePercent: report.within,
    avgCents: report.avgCents,
    absAvgCents: report.absCents,
    avgHnrDb,
    avgHarshDb,
    localScores: report.scores,
    noteSpans: spans.slice(0, 12).map((s) => ({
      t: `${s.start.toFixed(1)}s-${s.end.toFixed(1)}s`,
      note: noteName(s.mid),
      cents: report.rows[spans.indexOf(s)].cents,
      driftCents: s.drift,
      levelChangeDb: s.change == null ? null : Number(s.change.toFixed(1)),
      hnrDb: s.avgHnrDb,
      harshDb: s.avgHarshDb,
    })),
  };

  return report;
}

// 3. 统一 40ms 离线等步长精扫（自动挑选最强声道 + 提取 HNR / Harshness 频谱特征）
function scanRecording(audio, detector) {
  const sr = audio.sampleRate;
  const stride = Math.max(1, Math.round(sr / 16000));
  const len = Math.min(audio.length, Math.floor(30 * sr));
  const size = 1024;
  const step = Math.round(sr * 0.04);
  const mono = new Float32Array(Math.floor(len / stride));
  let channel = audio.getChannelData(0);
  let best = -1;
  for (let ch = 0; ch < audio.numberOfChannels; ch++) {
    const data = audio.getChannelData(ch);
    let power = 0;
    for (let i = 0; i < len; i += 5) power += data[i] ** 2;
    if (power > best) {
      best = power;
      channel = data;
    }
  }
  for (let i = 0; i < mono.length; i++) {
    let sum = 0;
    for (let j = 0; j < stride; j++) sum += channel[i * stride + j];
    mono[i] = sum / stride;
  }
  const frames = [];
  for (let i = 0; i + size * stride <= len; i += step) {
    const start = Math.floor(i / stride);
    const a = mono.subarray(start, start + size);
    const res = detector(a, sr / stride, { minFreq: 59, maxFreq: 2200, minRms: 0.0015, threshold: 0.16 });
    let power = 0;
    for (let j = i; j < i + size * stride; j++) power += channel[j] ** 2;
    const rms = Math.sqrt(power / (size * stride));
    const midi = res.freq > 0 && res.clarity >= 0.8 ? 69 + 12 * Math.log2(res.freq / 440) : -1;
    frames.push({
      t: i / sr,
      midi,
      rms,
      clarity: res.clarity ?? 0,
      hnrDb: midi > 0 ? res.hnrDb ?? null : null,
      harshDb: midi > 0 ? res.harshDb ?? null : null,
      centroidHz: midi > 0 ? res.centroidHz ?? 0 : 0,
      h1h2Db: midi > 0 ? res.h1h2Db ?? null : null,
      singersFormantDb: midi > 0 ? res.singersFormantDb ?? null : null,
      sfFocusDb: midi > 0 ? res.sfFocusDb ?? null : null,
      f1: midi > 0 ? res.f1 ?? null : null,
      f2: midi > 0 ? res.f2 ?? null : null,
      f3: midi > 0 ? res.f3 ?? null : null,
    });
  }
  const levels = frames.map((p) => p.rms).sort((a, b) => a - b);
  const floor = Math.max(0.0015, (quantile(levels, 0.9) || 0) * 0.025);
  frames.forEach((p) => {
    if (p.rms < floor) {
      p.midi = -1;
      p.hnrDb = null;
      p.harshDb = null;
    }
  });
  return frames;
}

return {measureTake,scanRecording,buildLocalCoachReport}})();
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
function assess(frames){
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
 const sustained=groups(windowAt(1.55,5.98),valid).sort((a,b)=>b.length-a.length)[0]||[];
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
   add('气息 · 长音',breathy ? `声门偏漏气 · HNR ${medHnr ?? '—'} dB` : dur.toFixed(1)+' 秒 · 波动 '+range+' dB',
     breathy
       ? `检测到声带闭合偏松（HNR ${medHnr ?? '—'} dB${medH1H2 != null ? `，H1-H2 ${medH1H2 > 0 ? '+' : ''}${medH1H2} dB` : ''}）。先轻哼「嗯」找声带闭合感，用平稳细气流带出声音。`
       : '尾段比开头'+(delta===0?'音量相近':(delta>0?'强 ':'弱 ')+Math.abs(delta)+' dB')+'。'+(dur<3?'轻吸气后，试着平稳唱满 4 秒。':range>=6?'保持麦距，试着把开头和结尾唱得一样响。':'声门闭合与气息流速稳定，下一次也尽量唱匀。'),at,breathy||dur<3||range>=6,false,[dur/4,range/6,delta/6]);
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
   missing('气息 · 长音','第一段请保持麦距，连唱 4 秒。');
   missing('声音稳定性','需要连续、清晰的长音。',true);
   missing('颤音','需要更长的连续音高。',true);
 }
 const short=windowAt(6.8,11.98);
 const cutoff=Math.max(.002,pct(short.map(f=>f.rms),.9)*.15);
 const attacks=groups(short,f=>valid(f)&&f.rms>=cutoff).filter(s=>s.length<=21);
 const events=attacks.map(g=>g[0].t);
 const intervals=events.slice(1).map((t,i)=>Math.abs(t-events[i]-1));
 if(intervals.length>=2&&events.length<=6){
   const err=Math.round(1000*intervals.reduce((a,b)=>a+b,0)/intervals.length);
   metrics.beat=err;
   add('节奏',events.length+' 个短音 · '+err+' ms','相邻起音与 1 秒间隔的平均差。'+(err>120?'跟着亮点，每拍唱一次，音与音分开。':'继续保持每秒一拍。'),events[0],err>120||events.length!==5,false,[events.length/5,err/150]);
   const jumps=attacks.map(g=>Math.abs(g[0].midi-med(g.map(midi)))*100);
   const big=jumps.filter(x=>x>50).length;
   add('起音',big+' 次音头偏移','比较起音和同一短音的中间音高。偏差超过半音时，先哼一下再起音。',events[jumps.indexOf(Math.max(...jumps))],big>=2,true,[big/attacks.length]);
 }else{
   missing('节奏','看亮点分开唱 5 个短「啊」，中间留空。');
   missing('起音','短音没有清楚分开，暂不判断。',true);
 }
 const sweep=windowAt(12.9,17.97),gv=sweep.filter(valid);
 const span=gv.length?spread(gv.map(midi)):0;
 const glide=vocalCues(sweep).glide;
 if(gv.length>=32&&span>=2.5){
   const lowPart = gv.slice(0, Math.max(6, Math.floor(gv.length * 0.35)));
   const highPart = gv.slice(Math.floor(gv.length * 0.65));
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
   add('换声 · 滑音',info,(event||flipEvent)?'回听高音衔接处是否突然变虚或断层。把音量收轻 30%，用「呜」提前混入头声滑过。':'上行滑音跨度 '+span.toFixed(1)+' 半音，声区衔接较平滑，未见明显断层翻假声。',event?glide.timestampSec+.35:gv[Math.floor(gv.length*0.6)].t,Boolean(event||flipEvent),false,[span/12,(glide?.gapMs||0)/160,(glide?.step||0)/2,(glide?.drop||0)/6]);
   add('喉位 · 上行稳定度',
     larynxTight ? `高音偏紧${f2Rise > 220 ? ` · F2 +${f2Rise} Hz` : ''}` : healthyRing ? '喉位松弛 · 明亮聚能' : '喉位整体平稳',
     larynxTight
       ? '上行高音时共振峰上漂或宽带偏刺，提示喉位上提挤卡。用轻微“哭泣”表情打开喉咙，声音再轻 30%。'
       : '上行同元音滑唱中共振峰与频谱聚焦较稳定，未见明显挤卡硬顶。',
     highPart[0].t, larynxTight, false);
 }else{
   missing('换声 · 滑音','用「呜」从舒服的低音慢慢滑高，不需要冲到极限。');
   missing('喉位 · 上行稳定度','完成上行滑音即可实时测算共振峰与喉位稳定度。');
 }
 const hum=voiced(19.15,20.92),open=voiced(21.22,23.85);
 if(hum.length>=12&&open.length>=12){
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
     : resDropped ? `开口掉暗 · 3kHz芯 ${openSf ?? '—'} dB`
     : resSpread ? '开口偏扁发散'
     : `面罩连贯 · 3kHz芯 ${openSf ?? '—'} dB`;
   const resTip = !matched
     ? '开口时保持原来的音高，再听音色有没有明显改变。'
     : resDropped
       ? '从「嗯」张口转「啊」时高频芯掉下去了（掉回嗓子眼）。保持声音位置挂在鼻梁上再轻轻张嘴。'
       : resSpread
         ? '张口后声音横向变扁发刺。下巴自然向下松开，保持竖向腔体空间。'
         : '哼鸣到开口共鸣衔接顺畅，声音位置成功保留在面罩高位置。';
   add('共鸣 · 嗯转啊', resLabel, resTip, 20.95, !matched || resDropped || resSpread, false, [diff, Number.isFinite(shift)?shift/800:0]);
 }else missing('共鸣 · 嗯转啊','在同一个音上先哼「嗯」，再慢慢张口唱「啊」。');
 const windows=[25,26,27,28,29].map(t=>voiced(t+.14,t+.9));
 const activeVowels = windows.filter(group=>group.length>=7);
 const n=activeVowels.length;
 if(n){
   const vowelSf = activeVowels.map(g=>{const xs=g.map(f=>f.singersFormantDb).filter(Number.isFinite);return xs.length?med(xs):null}).filter(Number.isFinite);
   const sfSpread = vowelSf.length>=3 ? +(Math.max(...vowelSf)-Math.min(...vowelSf)).toFixed(1) : null;
   add('咬字与元音统一', n+' / 5 段'+(sfSpread!=null?` · 共鸣差 ${sfSpread} dB`:''), sfSpread!=null&&sfSpread>9?'不同元音之间明暗落差较大，唱 e/i 别挤扁、唱 o/u 别闷回喉咙，保持统一共鸣管道。':'五个元音发声清晰、共鸣管道相对统一，保持同一位置连唱歌词。',25,sfSpread!=null&&sfSpread>9,true);
 } else missing('咬字与元音统一','跟着五个元音依次唱，避免伴奏干扰。',true);
 const main=cards.find(c=>c.flag),count=cards.filter(c=>c.at!=null).length;
 return {cards,extra,metrics,headline:main?'先练'+main.tag:count<5?'已测到 '+count+' / 5 段':'五段已完成',
   advice:main?main.tip:count===0?'没有捕捉到足够清晰的人声。检查麦克风，戴耳机再试一次。':count<5?cards.find(c=>c.at==null).tip:'回听你最想改善的一段，换成歌词再试一次。'};
}

const $=id=>root.getElementById(id);
const tasks=[
 ['听音模唱','听完唱「啊」4 秒','#a18cff','M4 12h3l3-8 4 16 3-8h3','先听参考音','先听，可高或低一个八度','啊——','跟着刚才的音，平稳唱满 4 秒'],
 ['跟拍短音','每拍一个短「啊」','#5ddbd0','M4 10v4m5-9v14m6-12v10m5-7v4','换气','每亮一格，唱一个短「啊」','啊 · 啊 · 啊 · 啊 · 啊','一秒一拍，短音之间留空'],
 ['向上滑音','用「呜」从低滑到高','#75adff','M3 18c10 0 7-12 18-12M16 3l5 3-3 5','换气','从舒服的低音开始','呜 ↗','慢慢滑高，保持连贯，不用冲高音'],
 ['哼鸣开口','同一个音「嗯」转「啊」','#f18bbe','M3 12q4-11 9 0t9 0M3 16q4-11 9 0t9 0','换气','先闭口哼，再张口唱','嗯——','闭口轻哼，保持音高'],
 ['连唱元音','a　e　i　o　u','#ffb67b','M4 17V7m4 13V4m4 13V7m4 8V9m4 5v-4','换气','跟着亮起的元音唱','a','每秒一个元音，保持同一个音高']
];
$('road').innerHTML=tasks.map(([name,line,color,d])=>'<div class="task"><svg aria-hidden="true" viewBox="0 0 24 24" stroke="'+color+'" fill="none" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="'+d+'"/></svg><strong>'+name+'</strong><span>'+line+'</span></div>').join('');
$('meter').innerHTML='<i></i>'.repeat(14);
let lastCue='',volume=0;
function promptAt(t){
 const i=Math.min(4,Math.floor(t/6)),s=t-i*6,task=tasks[i],prep=s<(i?1:2),n=Math.floor(s)-1;
 let title=task[prep?4:6],sub=task[prep?5:7],pills=[];
 if(i===1||i===4)pills=i===1?['1','2','3','4','5']:['a','e','i','o','u'];
 if(!prep&&i===4)title=pills[Math.min(n,4)];
 if(i===3&&s>=3){title='啊——';sub='慢慢张口，音高不变'}
 return {i,prep,title,sub,pills,n};
}
function draw(t=0){
 const canvas=$('surface'),w=canvas.clientWidth,h=canvas.clientHeight;
 if(!w||!h)return;
 const dpr=Math.min(2,window.devicePixelRatio||1);
 if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr)}
 const g=canvas.getContext('2d');g.setTransform(dpr,0,0,dpr,0,0);g.clearRect(0,0,w,h);
 const grad=g.createLinearGradient(0,0,w,0);
 ['#45f3e1','#7c91ff','#b16afd','#ff8ba5'].forEach((c,i)=>grad.addColorStop(i/3,c));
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
 const {i,prep,title,sub,pills,n}=promptAt(t);
 $('count').textContent=Math.ceil(30-t);$('unit').textContent='秒后完成';
 $('arc').setAttribute('stroke-dasharray',((30-t)*100/30)+' 100');
 Array.from($('progress').children).forEach((e,j)=>e.style.setProperty('--done',Math.min(100,Math.max(0,(t/6-j)*100))+'%'));
 const k=[i,title,n].join();
 if(k!==lastCue){
  lastCue=k;$('liveTag').textContent=(i+1)+' / 5　'+tasks[i][0];
  if($('cue').textContent!==title)$('cue').textContent=title;
  $('cue').style.color=prep?'#ffce98':tasks[i][2];$('subcue').textContent=sub;
  $('next').textContent=i===4?'唱完自动生成报告':'接下来 · '+tasks[i+1][1];
  $('beats').innerHTML=pills.map((v,j)=>'<span class="'+(!prep&&j===n?'active':'')+'">'+v+'</span>').join('');
 }
 Array.from($('meter').children).forEach((el,j)=>el.classList.toggle('hot',j<volume*14));draw(t);
}
let previous=null,activeURL='',audioFile,clipUntil=0;
function clipBounds(at){
 const base=Math.floor(at/6)*6;
 return [Math.max(base,at-.55),Math.min(base+6,Math.max(at+2.2,base+5.95))];
}
function preview(at){
 const p=$('listen');p.pause();const [a,b]=clipBounds(at);p.currentTime=a;clipUntil=b;
 p.play().catch(()=>{clipUntil=0});
}
$('listen').ontimeupdate=()=>{if(clipUntil&&$('listen').currentTime>=clipUntil){clipUntil=0;$('listen').pause()}};
$('listen').addEventListener('pointerdown',()=>clipUntil=0);
function button(text,fn,cls=''){
 const b=document.createElement('button');b.className=cls;b.textContent=text;b.onclick=fn;return b
}
function renderTest(r,file){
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
 $('test').classList.remove('running');$('start').disabled=false;$('startLabel').textContent='开始体检';
 $('count').textContent='30';$('unit').textContent='秒';$('arc').setAttribute('stroke-dasharray','100 100');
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
 return new File([buf],'VocoFix-30s-'+Date.now()+'.wav',{type:'audio/wav'});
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
   const frames=C.scanRecording({sampleRate:sr,length:x.length,numberOfChannels:1,getChannelData:()=>x},Y.detectPitchYIN);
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
  const sr=ctx.sampleRate;s.samples=new Float32Array(30*sr);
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
    s.watch=setTimeout(()=>{if(s===session)cancelCheck('录音中断，请保持页面在前台再试。')},34000);
    s.paint=setInterval(()=>guide(Math.min(29.999,Math.max(0,ctx.currentTime-first/sr))),50);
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
  if(session===s)cancelCheck(e.name==='NotAllowedError'?'请在网站设置中允许麦克风，然后再点开始体检。':'麦克风无法启动，请关闭其他录音应用，在 Safari 或 Chrome 中重试。');
 }
};



 return function showCheck(){
   scrollTop();
   draw();
 };
}
