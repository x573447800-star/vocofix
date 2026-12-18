// 混合声学前端引擎：FFT 谐波乘积谱 (HPS) 定八度 + YIN 亚采样精确测频 + 5 维声乐物理特征（HNR / H1-H2 / LPC 共振峰 / 歌手共振峰）
import { extractVoiceSourceFeatures } from './vocal-acoustics.js?v=142';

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

  // 计算谐波能量（覆盖 5000Hz 内全部 f0 整数倍谐波，防止把中低音 2.5–3.4kHz 的 9–16 次歌手共振峰谐波误判成气声噪声）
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

export function detectPitchYIN(buffer, sampleRate, options = {}) {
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
  const emptyFeatures = {
    freq: -1,
    rms,
    clarity: 0,
    hnrDb: null,
    harshDb: null,
    airRatioDb: null,
    centroidHz: 0,
    h1h2Db: null,
    singersFormantDb: null,
    sfFocusDb: null,
    spectralTiltDb: null,
    f1: null,
    f2: null,
    f3: null,
  };
  if (rms < minRms) {
    return emptyFeatures;
  }

  const halfSize = Math.floor(size / 2);
  const absMinTau = Math.max(2, Math.floor(sampleRate / maxFreq));
  const absMaxTau = Math.min(halfSize - 1, Math.floor(sampleRate / minFreq));
  if (absMaxTau <= absMinTau) {
    return emptyFeatures;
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
    return emptyFeatures;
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
    return emptyFeatures;
  }

  const spectral = mags
    ? extractSpectralFeatures(mags, size, sampleRate, freq)
    : { hnrDb: null, harshDb: null, airRatioDb: null, centroidHz: 0 };
  const voiceSource = mags
    ? extractVoiceSourceFeatures(mags, size, sampleRate, freq, options.fullAcoustics === false ? null : filtered)
    : { h1h2Db: null, singersFormantDb: null, sfFocusDb: null, spectralTiltDb: null, f1: null, f2: null, f3: null };

  return { freq, rms, clarity, ...spectral, ...voiceSource };
}

export function medianFilterMidi(recentMidis) {
  const valid = recentMidis.filter((v) => v > 0);
  if (!valid.length) return -1;
  valid.sort((a, b) => a - b);
  return valid[Math.floor(valid.length / 2)];
}
