// 混合声学前端引擎 v143：2阶抗喷麦高通 + 多候选 pYIN 谷点提取 + 奇偶谐波一致性防八度误差 + 5维声乐物理特征
import { extractVoiceSourceFeatures } from './vocal-acoustics.js?v=143';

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

// 对 YIN 局部极小值点执行 rawDiff 精细定位与抛物线亚采样插值
function refineTau(tau, rawDiff, absMinTau, absMaxTau) {
  let t = tau;
  let steps = 0;
  while (t > absMinTau && rawDiff[t - 1] < rawDiff[t] && steps < 4) { t--; steps++; }
  steps = 0;
  while (t + 1 < absMaxTau && rawDiff[t + 1] < rawDiff[t] && steps < 4) { t++; steps++; }

  let betterTau = t;
  if (t > 1 && t < absMaxTau) {
    const s0 = rawDiff[t - 1];
    const s1 = rawDiff[t];
    const s2 = rawDiff[t + 1];
    const denom = 2 * (2 * s1 - s2 - s0);
    if (Math.abs(denom) > 1e-12) {
      const shift = (s2 - s0) / denom;
      if (Math.abs(shift) <= 1) {
        betterTau = t + shift;
      }
    }
  }
  return { tau: t, betterTau };
}

// 奇偶谐波与任意 k 倍分频一致性打分：通杀 f/2..f/8 假长周期，同时保护强二次谐波胸声不被误判成 2f 高八度
function scorePitchCandidates(rawCandidates, mags, N, sampleRate, minFreq, maxFreq, prevFreq = 0) {
  if (!rawCandidates.length) return [];

  // 去重：0.35 半音内的重复候选只保留 clarity 更高者
  const sortedByClarity = rawCandidates.slice().sort((a, b) => b.clarity - a.clarity);
  const deduped = [];
  for (const c of sortedByClarity) {
    if (!deduped.some((d) => Math.abs(d.midi - c.midi) < 0.35)) {
      deduped.push(c);
    }
  }

  let noiseFloor = 1e-6;
  let maxMag = 1e-6;
  const binHz = mags ? sampleRate / N : 0;
  const maxBin = mags ? mags.length - 1 : 0;

  if (mags && binHz > 0) {
    const loB = Math.max(1, Math.floor(minFreq / binHz));
    const hiB = Math.min(maxBin, Math.ceil(Math.min(4000, sampleRate * 0.45) / binHz));
    const vals = [];
    for (let k = loB; k <= hiB; k++) {
      const v = mags[k];
      vals.push(v);
      if (v > maxMag) maxMag = v;
    }
    vals.sort((a, b) => a - b);
    noiseFloor = Math.max(1e-6, vals[Math.floor(vals.length * 0.4)] || 1e-6);
  }

  const peakAtHz = (hz) => {
    if (!mags || hz <= 0 || hz >= sampleRate * 0.49) return 0;
    const c = Math.round(hz / binHz);
    if (c < 1 || c > maxBin) return 0;
    const bw = Math.max(1, Math.min(2, Math.round((hz * 0.03) / binHz)));
    let best = 0;
    for (let k = Math.max(1, c - bw); k <= Math.min(maxBin, c + bw); k++) {
      if (mags[k] > best) best = mags[k];
    }
    return best;
  };

  // 有效显著峰门槛：必须同时超越局部噪声底与全谱主峰的 2%（杜绝纯正弦波 Hann 窗微弱旁瓣欺骗）
  const sigFloor = Math.max(noiseFloor * 4.0, maxMag * 0.02);

  for (const c of deduped) {
    const f = c.freq;
    let score = c.clarity;

    if (mags && binHz > 0) {
      const m = [0];
      for (let h = 1; h <= 8; h++) m.push(peakAtHz(f * h));
      const m1 = m[1], m2 = m[2], m3 = m[3], m4 = m[4], m5 = m[5];

      const oddSum = m1 + m3 + m5;
      const evenSum = m2 + m4;
      const harmTotal = oddSum + evenSum + 1e-9;
      const oddRatio = oddSum / harmTotal;

      // 1. 通用反假长周期 (f0 / k, k = 2..8)：若基频 m1 远低于全谱主峰（且非真实缺失基频 m2+m3 同时显著），必为假分频
      const hasMissingFundamental = m2 >= maxMag * 0.14 && m3 >= maxMag * 0.10 && m2 >= sigFloor && m3 >= sigFloor;
      const weakFundamental = m1 < Math.max(sigFloor, maxMag * 0.035);
      const isFakeSub2 = evenSum >= sigFloor && oddRatio < 0.22 && m1 < m2 * 0.16;
      const isFakeHighDivisor = weakFundamental && !hasMissingFundamental;

      // 检查是否与其他更高频强候选呈 k 倍整数周期镜像关系 (k = 2..8)
      let isPeriodMirror = false;
      for (const hi of deduped) {
        if (hi === c || hi.freq <= f * 1.7 || hi.clarity < 0.72) continue;
        const ratio = hi.freq / f;
        const k = Math.round(ratio);
        if (k >= 2 && k <= 8 && Math.abs(ratio - k) < 0.07) {
          let nonMult = 0;
          let mult = 0;
          for (let h = 1; h <= Math.min(8, k * 2); h++) {
            if (h % k === 0) mult += m[h];
            else nonMult += m[h];
          }
          if (mult >= sigFloor && (nonMult < mult * 0.14 || (m1 < maxMag * 0.04 && !hasMissingFundamental))) {
            isPeriodMirror = true;
            break;
          }
        }
      }

      if (isFakeSub2) score -= 0.62;
      if (isFakeHighDivisor) score -= 0.68;
      if (isPeriodMirror) score -= 0.72;

      // 2. 反假倍频 (2*f0)：保护强胸声 (H2 > H1) 不被误判成高八度
      let isFakeOctaveUp = false;
      if (f * 0.5 >= minFreq) {
        const mHalf = peakAtHz(f * 0.5);
        const m15 = peakAtHz(f * 1.5);
        const nLo = peakAtHz(f * 0.75);
        const nHi = peakAtHz(f * 1.25);
        const localRef = Math.max(sigFloor * 0.7, (nLo + nHi) * 0.5);
        const subWithOdd3 =
          mHalf > m1 * 0.14 &&
          mHalf > Math.max(localRef * 3.5, maxMag * 0.045) &&
          m15 > m1 * 0.10 &&
          m15 > Math.max(localRef * 2.8, maxMag * 0.04);
        const veryStrongSub = mHalf > m1 * 0.38 && mHalf > Math.max(localRef * 4.5, maxMag * 0.12);
        if (subWithOdd3 || veryStrongSub) {
          isFakeOctaveUp = true;
          score -= 0.48;
        }
      }

      // 3. 真实基频与泛音结构微加分（仅在未触发假分频/假倍频时生效）
      if (!isFakeSub2 && !isFakeHighDivisor && !isPeriodMirror && !isFakeOctaveUp) {
        if (m1 >= Math.max(sigFloor, maxMag * 0.08)) score += 0.08;
        let support = 0;
        if (m2 >= sigFloor && m2 > m1 * 0.05) support += 0.025;
        if (m3 >= sigFloor && m3 > m1 * 0.05) support += 0.025;
        if (m4 >= sigFloor && m4 > m1 * 0.05) support += 0.02;
        score += support;
      }
    }

    // 实时模式可选上一帧连续性温和引导
    if (prevFreq > 0) {
      const stDiff = Math.abs(12 * Math.log2(f / prevFreq));
      if (stDiff <= 3.5) score += 0.06 * (1 - stDiff / 4.5);
      else if (Math.abs(stDiff - 12) <= 1.2) score -= 0.08;
    }

    c.score = Number(score.toFixed(4));
  }

  deduped.sort((a, b) => b.score - a.score);
  return deduped.slice(0, 4);
}

export function detectPitchYIN(buffer, sampleRate, options = {}) {
  const minFreq = options.minFreq ?? 75;
  const maxFreq = options.maxFreq ?? 1000;
  const threshold = options.threshold ?? 0.20;
  const minRms = options.minRms ?? 0.006;
  const prevFreq = options.prevFreq ?? 0;

  const size = buffer.length;
  // 两级级联高通滤波（等效 2 阶滚降）：强力滤除直流偏移、50Hz 交流电与近麦喷麦低频轰鸣，同时保留最低测音下限
  const hpCutoff = Math.min(58, Math.max(40, minFreq * 0.80));
  const rc = 1 / (2 * Math.PI * hpCutoff);
  const dt = 1 / sampleRate;
  const alpha = rc / (rc + dt);

  const stage1 = new Float32Array(size);
  const filtered = new Float32Array(size);
  stage1[0] = buffer[0];
  for (let i = 1; i < size; i++) {
    stage1[i] = alpha * (stage1[i - 1] + buffer[i] - buffer[i - 1]);
  }
  filtered[0] = stage1[0];
  let rmsSum = filtered[0] * filtered[0];
  for (let i = 1; i < size; i++) {
    filtered[i] = alpha * (filtered[i - 1] + stage1[i] - stage1[i - 1]);
    rmsSum += filtered[i] * filtered[i];
  }
  const rms = Math.sqrt(rmsSum / size);

  const emptyFeatures = {
    freq: -1,
    rms,
    clarity: 0,
    candidates: [],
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

  // 计算一次 FFT，同时服务于多候选奇偶谐波校验与 5 维声学频谱特征提取（零重复开销）
  const isPow2 = (size & (size - 1)) === 0;
  const mags = isPow2 ? computeMagnitudeSpectrum(filtered) : null;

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

  // 提取全部 pYIN 真实局部谷点候选（彻底告别粗糙单帧 HPS 强锁八度）
  const maxCandThresh = Math.max(threshold + 0.16, 0.36);
  const rawCandidates = [];

  const pushValley = (valleyTau) => {
    const yinVal = yinBuffer[valleyTau];
    const { betterTau } = refineTau(valleyTau, rawDiff, absMinTau, absMaxTau);
    const freq = sampleRate / betterTau;
    if (freq < minFreq || freq > maxFreq) return;
    const clarity = Math.max(0, Math.min(1, 1 - yinVal));
    rawCandidates.push({
      tau: valleyTau,
      freq,
      midi: 69 + 12 * Math.log2(freq / 440),
      clarity,
      score: clarity,
    });
  };

  for (let tau = absMinTau; tau < absMaxTau; tau++) {
    if (yinBuffer[tau] < maxCandThresh && yinBuffer[tau] <= yinBuffer[tau - 1] && yinBuffer[tau] < yinBuffer[tau + 1]) {
      pushValley(tau);
    }
  }

  // 兜底：若区间边界单调形成极小值但未触发局部双侧拐点
  if (!rawCandidates.length) {
    let bestT = -1;
    let bestV = threshold;
    for (let tau = absMinTau; tau < absMaxTau; tau++) {
      if (yinBuffer[tau] < bestV) {
        bestV = yinBuffer[tau];
        bestT = tau;
      }
    }
    if (bestT !== -1) pushValley(bestT);
  }

  if (!rawCandidates.length) {
    return emptyFeatures;
  }

  // 针对强胸声二次谐波占优场景：主动核验高频强候选对应的 2*tau（低八度真基频）是否存在真实谷点
  const baseCount = Math.min(3, rawCandidates.length);
  for (let i = 0; i < baseCount; i++) {
    const subTau = Math.round(rawCandidates[i].tau * 2);
    if (subTau > absMinTau && subTau < absMaxTau - 1) {
      const lo = Math.max(absMinTau, subTau - 3);
      const hi = Math.min(absMaxTau - 1, subTau + 3);
      let bestT = -1;
      let bestV = 0.44;
      for (let t = lo; t <= hi; t++) {
        if (yinBuffer[t] < bestV) {
          bestV = yinBuffer[t];
          bestT = t;
        }
      }
      if (bestT !== -1) pushValley(bestT);
    }
  }

  const scored = scorePitchCandidates(rawCandidates, mags, size, sampleRate, minFreq, maxFreq, prevFreq);
  if (!scored.length) {
    return emptyFeatures;
  }

  // 若所有候选都没有一个达到清晰度准入门槛（除非谐波校验明显支持低八度真基频），返回无声
  const best = scored[0];
  const minAcceptClarity = 1 - Math.max(threshold + 0.08, 0.28);
  if (best.clarity < minAcceptClarity) {
    return emptyFeatures;
  }

  const freq = best.freq;
  const clarity = best.clarity;

  const spectral = mags
    ? extractSpectralFeatures(mags, size, sampleRate, freq)
    : { hnrDb: null, harshDb: null, airRatioDb: null, centroidHz: 0 };
  const voiceSource = mags
    ? extractVoiceSourceFeatures(mags, size, sampleRate, freq, options.fullAcoustics === false ? null : filtered)
    : { h1h2Db: null, singersFormantDb: null, sfFocusDb: null, spectralTiltDb: null, f1: null, f2: null, f3: null };

  return {
    freq,
    rms,
    clarity,
    candidates: scored.map((c) => ({
      freq: c.freq,
      midi: c.midi,
      clarity: c.clarity,
      score: c.score,
    })),
    ...spectral,
    ...voiceSource,
  };
}

export function medianFilterMidi(recentMidis) {
  const valid = recentMidis.filter((v) => v > 0);
  if (!valid.length) return -1;
  valid.sort((a, b) => a - b);
  return valid[Math.floor(valid.length / 2)];
}
