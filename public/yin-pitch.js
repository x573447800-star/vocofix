// 混合基频检测引擎：FFT 谐波乘积谱 (HPS) 定八度 + YIN 亚采样点精确测频（人声实测精准版）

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

function estimateCoarsePitchHPS(samples, sampleRate, minFreq, maxFreq) {
  const N = samples.length;
  const mags = computeMagnitudeSpectrum(samples);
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
  if (rms < minRms) return { freq: -1, rms, clarity: 0 };

  const halfSize = Math.floor(size / 2);
  const absMinTau = Math.max(2, Math.floor(sampleRate / maxFreq));
  const absMaxTau = Math.min(halfSize - 1, Math.floor(sampleRate / minFreq));
  if (absMaxTau <= absMinTau) return { freq: -1, rms, clarity: 0 };

  const hpsFreq = estimateCoarsePitchHPS(filtered, sampleRate, minFreq, maxFreq);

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

  if (tauEstimate === -1) return { freq: -1, rms, clarity: 0 };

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
  if (freq < minFreq || freq > maxFreq) return { freq: -1, rms, clarity: 0 };

  return { freq, rms, clarity };
}

export function medianFilterMidi(recentMidis) {
  const valid = recentMidis.filter((v) => v > 0);
  if (!valid.length) return -1;
  valid.sort((a, b) => a - b);
  return valid[Math.floor(valid.length / 2)];
}
