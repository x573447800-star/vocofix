// VocoFix v143 — 端侧 5 维声乐物理显微镜引擎（LPC 共振峰 F1/F2/F3 · H1-H2 声门闭合厚度 · 歌手共振峰解耦 · 去颤音 Jitter/Shimmer · 换声突变四联征 · 双语 C3/C4 自适应记谱）

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const median = (xs) => {
  if (!xs.length) return 0;
  const a = xs.slice().sort((x, y) => x - y);
  return (a[Math.floor((a.length - 1) / 2)] + a[Math.floor(a.length / 2)]) / 2;
};
const mean = (xs) => (xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : 0);
const noteName = (m, lang = 'en') => {
  const i = Math.round(m);
  const zh = String(lang || '').toLowerCase().startsWith('zh');
  return NOTE_NAMES[((i % 12) + 12) % 12] + (Math.floor(i / 12) - (zh ? 2 : 1));
};
const fmtSec = (sec) => {
  const s = Math.max(0, Number(sec) || 0);
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem < 10 ? '0' : ''}${rem.toFixed(1)}`;
};

// 1. 12 阶 Levinson-Durbin 自回归线性预测 (LPC) 提取声道共振峰 F1 / F2 / F3
export function extractFormantsLPC(samples, sampleRate) {
  if (!samples || samples.length < 128 || !sampleRate) {
    return { f1: null, f2: null, f3: null };
  }
  // 将分析采样率折算至 ~8–11 kHz（奈奎斯特 4–5.5kHz，使 10–12 阶 LPC 极点全部聚焦在人声 F1–F3 声道共振峰）
  const decim = sampleRate > 12500 ? Math.max(1, Math.round(sampleRate / 10000)) : 1;
  const effSr = sampleRate / decim;
  const n = Math.floor(samples.length / decim);
  if (n < 96) return { f1: null, f2: null, f3: null };

  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let acc = 0;
    const base = i * decim;
    for (let j = 0; j < decim; j++) acc += samples[base + j];
    x[i] = acc / decim;
  }

  // 一阶预加重 (α = 0.97) 抵消声门辐射 -6dB/oct 倾斜，加汉明窗
  const y = new Float32Array(n);
  let prev = 0;
  for (let i = 0; i < n; i++) {
    const pre = x[i] - 0.97 * prev;
    prev = x[i];
    const win = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (n - 1));
    y[i] = pre * win;
  }

  const order = clamp(Math.round(effSr / 1000) + 2, 10, 14);
  const r = new Float64Array(order + 1);
  for (let lag = 0; lag <= order; lag++) {
    let sum = 0;
    for (let i = 0; i < n - lag; i++) sum += y[i] * y[i + lag];
    r[lag] = sum;
  }
  if (r[0] < 1e-9) return { f1: null, f2: null, f3: null };
  r[0] *= 1.0001; // 轻微白噪正则化避免病态矩阵

  // Levinson-Durbin 递推求解全极点系数 a[0..order]
  const a = new Float64Array(order + 1);
  const aPrev = new Float64Array(order + 1);
  a[0] = 1;
  let err = r[0];
  for (let k = 1; k <= order; k++) {
    let num = 0;
    for (let j = 1; j < k; j++) num += a[j] * r[k - j];
    const refl = -(r[k] + num) / Math.max(1e-12, err);
    if (!Number.isFinite(refl) || Math.abs(refl) >= 0.999) break;
    aPrev.set(a);
    a[k] = refl;
    for (let j = 1; j < k; j++) a[j] = aPrev[j] + refl * aPrev[k - j];
    err *= 1 - refl * refl;
    if (err <= 1e-12) break;
  }

  // 在 180 Hz – min(4200 Hz, effSr * 0.46) 区间以 25 Hz 网格计算 LPC 对数包络寻峰
  const minHz = 180;
  const maxHz = Math.min(4200, effSr * 0.46);
  const stepHz = 25;
  const bins = Math.floor((maxHz - minHz) / stepHz) + 1;
  if (bins < 8) return { f1: null, f2: null, f3: null };
  const env = new Float64Array(bins);
  for (let b = 0; b < bins; b++) {
    const hz = minHz + b * stepHz;
    const w = (2 * Math.PI * hz) / effSr;
    let re = 1;
    let im = 0;
    for (let k = 1; k <= order; k++) {
      re += a[k] * Math.cos(w * k);
      im -= a[k] * Math.sin(w * k);
    }
    const mag2 = re * re + im * im;
    env[b] = -10 * Math.log10(Math.max(1e-12, mag2));
  }

  // 局部极大值 + 抛物线插值 + 突出度过滤（去除微弱伪峰）
  const peaks = [];
  for (let b = 1; b < bins - 1; b++) {
    if (env[b] > env[b - 1] && env[b] >= env[b + 1]) {
      const denom = env[b - 1] - 2 * env[b] + env[b + 1];
      const shift = Math.abs(denom) > 1e-9 ? clamp(0.5 * (env[b - 1] - env[b + 1]) / denom, -0.5, 0.5) : 0;
      const hz = minHz + (b + shift) * stepHz;
      // 简单局部突出度：比左右 ±100Hz 谷底至少高 1.2 dB
      const lIdx = Math.max(0, b - 4);
      const rIdx = Math.min(bins - 1, b + 4);
      const prom = env[b] - Math.max(env[lIdx], env[rIdx]);
      if (prom >= 0.6) peaks.push({ hz: Math.round(hz), db: env[b], prom });
    }
  }

  // 按人声声道生理范围有序匹配 F1 / F2 / F3
  let f1 = null;
  let f2 = null;
  let f3 = null;
  for (const p of peaks) {
    if (f1 === null && p.hz >= 220 && p.hz <= 1050) {
      f1 = p.hz;
    } else if (f2 === null && p.hz >= Math.max(820, (f1 || 300) + 260) && p.hz <= 2850) {
      f2 = p.hz;
    } else if (f3 === null && p.hz >= Math.max(2050, (f2 || 1500) + 320) && p.hz <= 3950) {
      f3 = p.hz;
      break;
    }
  }
  return { f1, f2, f3 };
}

// 2. 从 FFT 幅度谱提取声门闭合厚度 H1-H2、歌手共振峰聚能比（2.5–3.4kHz vs 宽带刺耳）、频谱倾斜
export function extractVoiceSourceFeatures(mags, N, sampleRate, f0, samples = null) {
  if (!mags || !f0 || f0 < 55) {
    return {
      h1h2Db: null,
      singersFormantDb: null,
      sfFocusDb: null,
      spectralTiltDb: null,
      f1: null,
      f2: null,
      f3: null,
    };
  }
  const binHz = sampleRate / N;
  const maxBin = mags.length - 1;

  const harmonicPeak = (targetHz) => {
    const c = Math.round(targetHz / binHz);
    if (c < 1 || c > maxBin) return 0;
    const lo = Math.max(1, c - 2);
    const hi = Math.min(maxBin, c + 2);
    let best = 0;
    for (let k = lo; k <= hi; k++) {
      if (mags[k] > best) best = mags[k];
    }
    return best;
  };

  // H1 - H2（声门闭合与胸/混/假声厚度核心物理量）
  const h1 = harmonicPeak(f0);
  const h2 = harmonicPeak(f0 * 2);
  const h1h2Db = h1 > 1e-7 && h2 > 1e-7
    ? Number(clamp(20 * Math.log10(h1 / h2), -18, 24).toFixed(2))
    : null;

  // 分频带平均功率密度：低频暖度 (100–1000Hz)、歌手共振峰芯 (2500–3400Hz)、高频宽带毛刺区 (3700–5500Hz)
  const bandMeanPower = (loHz, hiHz) => {
    const lo = Math.max(1, Math.floor(loHz / binHz));
    const hi = Math.min(maxBin, Math.floor(hiHz / binHz));
    if (hi < lo) return 1e-12;
    let p = 0;
    for (let k = lo; k <= hi; k++) p += mags[k] * mags[k];
    return Math.max(1e-12, p / (hi - lo + 1));
  };
  const bandTotalPower = (loHz, hiHz) => {
    const lo = Math.max(1, Math.floor(loHz / binHz));
    const hi = Math.min(maxBin, Math.floor(hiHz / binHz));
    if (hi < lo) return 1e-12;
    let p = 0;
    for (let k = lo; k <= hi; k++) p += mags[k] * mags[k];
    return Math.max(1e-12, p);
  };

  const lowPower = bandTotalPower(100, 1200);
  const sfPower = bandTotalPower(2500, 3400);
  const sfDensity = bandMeanPower(2500, 3400);
  const upperHarshDensity = bandMeanPower(3700, 5500);
  const lowMidDensity = bandMeanPower(150, 900);
  const highDensity = bandMeanPower(1800, 4200);

  // 歌手共振峰能量比（越高越明亮有穿透力）
  const singersFormantDb = Number(clamp(10 * Math.log10(sfPower / lowPower), -36, 12).toFixed(2));
  // 歌手共振峰聚焦度（正值越大说明 2.5-3.4kHz 窄峰聚焦良好而非 3.7-5.5kHz 宽带刺耳发炸）
  const sfFocusDb = Number(clamp(10 * Math.log10(sfDensity / upperHarshDensity), -15, 24).toFixed(2));
  // 频谱倾斜（高区相对低区的 dB 衰减，越负越闷暗，越接近 0 或正越亮/冲）
  const spectralTiltDb = Number(clamp(10 * Math.log10(highDensity / lowMidDensity), -40, 12).toFixed(2));

  const formants = samples ? extractFormantsLPC(samples, sampleRate) : { f1: null, f2: null, f3: null };

  return {
    h1h2Db,
    singersFormantDb,
    sfFocusDb,
    spectralTiltDb,
    f1: formants.f1,
    f2: formants.f2,
    f3: formants.f3,
  };
}

// 3. 在稳态音符段内计算「去颤音」二阶基频微抖动 (RAP Jitter %) 与振幅微抖动 (Shimmer dB)
export function computeSpanPerturbation(frames) {
  const valid = (frames || []).filter((p) => Number.isFinite(p?.midi) && p.midi > 0 && Number.isFinite(p?.rms) && p.rms > 0);
  if (valid.length < 5) return { jitterPct: null, shimmerDb: null };

  let jitterSum = 0;
  let shimmerSum = 0;
  let count = 0;
  for (let i = 1; i < valid.length - 1; i++) {
    // 使用二阶局部平滑差值，避免把健康的 5–7Hz 周期颤音误判为声带紧张微抖动
    const fPrev = 440 * Math.pow(2, (valid[i - 1].midi - 69) / 12);
    const fCur = 440 * Math.pow(2, (valid[i].midi - 69) / 12);
    const fNext = 440 * Math.pow(2, (valid[i + 1].midi - 69) / 12);
    const localAvgF = (fPrev + fNext) * 0.5;
    if (localAvgF > 40) jitterSum += Math.abs(fCur - localAvgF) / localAvgF;

    const dbPrev = 20 * Math.log10(valid[i - 1].rms);
    const dbCur = 20 * Math.log10(valid[i].rms);
    const dbNext = 20 * Math.log10(valid[i + 1].rms);
    shimmerSum += Math.abs(dbCur - (dbPrev + dbNext) * 0.5);
    count++;
  }
  if (!count) return { jitterPct: null, shimmerDb: null };
  return {
    jitterPct: Number(((jitterSum / count) * 100).toFixed(2)),
    shimmerDb: Number((shimmerSum / count).toFixed(2)),
  };
}

// 4. 换声区突变四联征检测（覆盖跨音符跃变 + 连续滑音断层，区分：翻假声断层 / 真声硬扯 / 平滑过渡 / 未触及换声区）
export function detectRegisterTransitions(spans, frames = [], lang = 'zh') {
  const events = [];

  // A. 扫描相邻连贯音符段之间的四联征突变
  for (let i = 1; i < spans.length; i++) {
    const a = spans[i - 1];
    const b = spans[i];
    const gapSec = b.start - a.end;
    if (gapSec > 0.22 || a.end - a.start < 0.16 || b.end - b.start < 0.16) continue;
    const interval = b.mid - a.mid;
    if (Math.abs(interval) < 2.0) continue;

    const h1h2Jump = Number.isFinite(a.avgH1H2Db) && Number.isFinite(b.avgH1H2Db)
      ? Number((b.avgH1H2Db - a.avgH1H2Db).toFixed(1))
      : 0;
    const hnrDrop = Number.isFinite(a.avgHnrDb) && Number.isFinite(b.avgHnrDb)
      ? Number((a.avgHnrDb - b.avgHnrDb).toFixed(1))
      : 0;
    const centroidDrop = Number.isFinite(a.avgCentroidHz) && Number.isFinite(b.avgCentroidHz)
      ? Math.round(a.avgCentroidHz - b.avgCentroidHz)
      : 0;
    const aRms = median((a.frames || []).slice(-4).map((p) => p.rms).filter((v) => v > 0));
    const bRms = median((b.frames || []).slice(0, 4).map((p) => p.rms).filter((v) => v > 0));
    const levelDropDb = aRms > 0 && bRms > 0 ? Number((20 * Math.log10(aRms / bRms)).toFixed(1)) : 0;

    let signals = 0;
    const reasons = [];
    if (gapSec >= 0.06 && gapSec <= 0.22 && interval > 2.5) { signals++; reasons.push('break_gap'); }
    if (interval > 0 && h1h2Jump >= 4.5) { signals += 1.5; reasons.push('flip_thin'); }
    if (interval < 0 && h1h2Jump <= -5.0) { signals += 1.2; reasons.push('drop_heavy'); }
    if (hnrDrop >= 4.2) { signals++; reasons.push('hnr_drop'); }
    if (interval > 0 && centroidDrop >= 350) { signals++; reasons.push('tone_hollow'); }
    if (interval > 0 && levelDropDb >= 5.0) { signals++; reasons.push('level_drop'); }

    if (signals >= 1.5) {
      events.push({
        type: h1h2Jump >= 4.5 || reasons.includes('break_gap') ? 'break_flip' : 'timbre_shift',
        timestampSec: Number(Math.max(0, a.end - 0.12).toFixed(2)),
        timestamp: fmtSec(Math.max(0, a.end - 0.12)),
        fromNote: noteName(a.mid, lang),
        toNote: noteName(b.mid, lang),
        intervalSemitones: Number(interval.toFixed(1)),
        h1h2Jump,
        hnrDrop,
        centroidDrop,
        levelDropDb,
        severity: Number(signals.toFixed(1)),
        reasons,
      });
    }
  }

  // B. 扫描连续滑音中的瞬时断层 / 突跳 / 翻薄假声
  const valid = (p) => Number.isFinite(p?.midi) && p.midi > 0 && Number.isFinite(p?.rms) && p.rms > 0 && (p.clarity ?? 1) >= 0.78;
  for (let i = 5; i + 5 < frames.length; i++) {
    const prev = frames[i - 1];
    const cur = frames[i];
    if (!valid(prev) || !valid(cur)) continue;
    const dt = cur.t - prev.t;
    if (dt > 0.18) continue;
    const step = cur.midi - prev.midi;
    const h1h2Jump = Number.isFinite(prev.h1h2Db) && Number.isFinite(cur.h1h2Db) ? cur.h1h2Db - prev.h1h2Db : 0;
    if (step >= 1.8 && step <= 7 && (h1h2Jump >= 4.5 || dt >= 0.08)) {
      const ts = Number(Math.max(0, prev.t - 0.1).toFixed(2));
      if (!events.some((e) => Math.abs(e.timestampSec - ts) < 0.6)) {
        events.push({
          type: 'break_flip',
          timestampSec: ts,
          timestamp: fmtSec(ts),
          fromNote: noteName(prev.midi, lang),
          toNote: noteName(cur.midi, lang),
          intervalSemitones: Number(step.toFixed(1)),
          h1h2Jump: Number(h1h2Jump.toFixed(1)),
          hnrDrop: 0,
          centroidDrop: 0,
          levelDropDb: 0,
          severity: 2.0,
          reasons: ['glide_flip'],
        });
      }
    }
  }

  events.sort((x, y) => y.severity - x.severity);
  return events;
}

// 5. 5 维声乐物理显微镜综合评估（音准 / 气息 / 共鸣 / 喉位 / 换声）
export function evaluateFiveVocalDimensions(take, pitchReport, lang = 'zh') {
  const zh = String(lang || '').toLowerCase().startsWith('zh');
  const t = (a, b) => (zh ? a : b);
  const spans = take?.spans || [];
  const frames = take?.pool || [];

  if (!take?.usable || !spans.length) {
    return {
      ready: false,
      summary: null,
      dimensions: {
        pitch: { status: 'insufficient', score: null, badge: t('片段不足', 'Too short'), tip: t('清唱 5 秒以上即可开始 5 维体检。', 'Sing solo for 5+ seconds to unlock 5D vocal analysis.'), timestampSec: null },
        breath: { status: 'insufficient', score: null, badge: t('片段不足', 'Too short'), tip: t('保持麦距，平稳唱一个 3 秒长音。', 'Hold a steady 3s note at fixed mic distance.'), timestampSec: null },
        resonance: { status: 'insufficient', score: null, badge: t('片段不足', 'Too short'), tip: t('用清晰元音唱一句，检测共鸣位置。', 'Sing a clear vowel phrase to inspect resonance.'), timestampSec: null },
        larynx: { status: 'insufficient', score: null, badge: t('片段不足', 'Too short'), tip: t('包含中高音推进，系统将测算共振峰与喉位稳定度。', 'Include an ascending phrase to check larynx stability.'), timestampSec: null },
        register: { status: 'insufficient', score: null, badge: t('片段不足', 'Too short'), tip: t('包含跨音区过渡即可检测换声衔接。', 'Sing across registers to inspect passaggio.'), timestampSec: null },
      },
      metrics: {},
      registerEvents: [],
    };
  }

  // 聚合全段物理特征
  const hnrs = spans.map((s) => s.avgHnrDb).filter(Number.isFinite);
  const h1h2s = spans.map((s) => s.avgH1H2Db).filter(Number.isFinite);
  const sfs = spans.map((s) => s.avgSingersFormantDb).filter(Number.isFinite);
  const sfFocuses = spans.map((s) => s.avgSfFocusDb).filter(Number.isFinite);
  const harshes = spans.map((s) => s.avgHarshDb).filter(Number.isFinite);
  const centroids = spans.map((s) => s.avgCentroidHz).filter((v) => Number.isFinite(v) && v > 0);
  const f1s = spans.map((s) => s.avgF1).filter(Number.isFinite);
  const f2s = spans.map((s) => s.avgF2).filter(Number.isFinite);
  const f3s = spans.map((s) => s.avgF3).filter(Number.isFinite);
  const jitters = spans.map((s) => s.jitterPct).filter(Number.isFinite);
  const shimmers = spans.map((s) => s.shimmerDb).filter(Number.isFinite);
  const airRatios = frames.map((f) => f.airRatioDb).filter(Number.isFinite);

  const avgHnrDb = hnrs.length ? Number(median(hnrs).toFixed(1)) : null;
  const avgH1H2Db = h1h2s.length ? Number(median(h1h2s).toFixed(1)) : null;
  const avgSfDb = sfs.length ? Number(median(sfs).toFixed(1)) : null;
  const avgSfFocusDb = sfFocuses.length ? Number(median(sfFocuses).toFixed(1)) : null;
  const avgHarshDb = harshes.length ? Number(median(harshes).toFixed(1)) : null;
  const avgCentroidHz = centroids.length ? Math.round(median(centroids)) : null;
  const avgF1 = f1s.length ? Math.round(median(f1s)) : null;
  const avgF2 = f2s.length ? Math.round(median(f2s)) : null;
  const avgF3 = f3s.length ? Math.round(median(f3s)) : null;
  const avgJitterPct = jitters.length ? Number(median(jitters).toFixed(2)) : null;
  const avgShimmerDb = shimmers.length ? Number(median(shimmers).toFixed(2)) : null;
  const avgAirRatioDb = airRatios.length ? Number(median(airRatios).toFixed(1)) : null;

  // ========== 维度 1：音准 (Pitch) ==========
  const pitchIssue = (pitchReport?.issues || []).find((i) => i.key === 'pitch');
  const pitchScore = Number.isFinite(pitchReport?.within) ? pitchReport.within : null;
  const pitchDim = {
    status: pitchScore == null ? 'neutral' : pitchScore >= 82 ? 'good' : pitchScore >= 60 ? 'warn' : 'issue',
    score: pitchScore,
    badge: pitchScore == null
      ? t('音段偏短', 'Short phrase')
      : `${pitchScore}% · ${pitchReport.avgCents > 0 ? '+' : ''}${pitchReport.avgCents}¢`,
    tip: pitchScore == null
      ? t('清唱更长乐句以获得稳定音准率。', 'Sing a longer phrase for stable pitch accuracy.')
      : pitchScore >= 82
        ? t('整体音准扎实，可切换到歌词或更高音区检验。', 'Solid pitch center. Try full lyrics or higher phrases.')
        : t(`主偏移约 ${pitchReport.avgCents > 0 ? '偏高 +' : '偏低 '}${pitchReport.avgCents}¢，先轻哼找准再开口。`, `Avg drift ${pitchReport.avgCents > 0 ? '+' : ''}${pitchReport.avgCents}¢. Hum the target pitch before opening.`),
    timestampSec: pitchIssue?.timestampSec ?? null,
    timestamp: pitchIssue?.timestamp ?? null,
  };

  // ========== 维度 2：气息 (Breath Support & Closure) ==========
  // 区分漏气(低 HNR / 高 H1-H2 / 高气噪) vs 尾音塌陷(电平掉 dB / 尾音下坠) vs 气息平稳
  const sustainSpans = spans.filter((s) => s.end - s.start >= 0.45);
  const breathPool = sustainSpans.length ? sustainSpans : spans;
  const scoredBreath = breathPool.map((s) => {
    const hnrLeak = Number.isFinite(s.avgHnrDb) && s.avgHnrDb < 14.5 ? clamp((14.5 - s.avgHnrDb) / 8.5, 0, 1) : 0;
    const h1h2Leak = Number.isFinite(s.avgH1H2Db) && s.avgH1H2Db > 7.5 ? clamp((s.avgH1H2Db - 7.5) / 8, 0, 1) : 0;
    const dropCollapse = s.change != null && s.change < -3.5 ? clamp((-s.change - 3.5) / 7.5, 0, 1) : 0;
    const pitchSag = s.drift < -12 ? clamp((-s.drift - 12) / 26, 0, 1) : 0;
    const shimmerP = Number.isFinite(s.shimmerDb) && s.shimmerDb > 1.3 ? clamp((s.shimmerDb - 1.3) / 2.2, 0, 1) : 0;
    const overPush = s.change != null && s.change > 5.0 ? clamp((s.change - 5.0) / 6, 0, 1) : 0;
    const risk = clamp(hnrLeak * 0.48 + h1h2Leak * 0.22 + dropCollapse * 0.35 + pitchSag * 0.25 + shimmerP * 0.18 + overPush * 0.2, 0, 1);
    return { s, risk, hnrLeak, h1h2Leak, dropCollapse, pitchSag, overPush };
  });
  const worstBreath = scoredBreath.reduce((a, b) => (b.risk > a.risk ? b : a), scoredBreath[0]);
  const breathScore = clamp(Math.round(95 - (mean(scoredBreath.map((x) => x.risk)) * 0.55 + worstBreath.risk * 0.45) * 58), 32, 97);
  const isBreathy =
    (avgHnrDb !== null && avgHnrDb < 14.8) ||
    worstBreath.hnrLeak >= 0.32 ||
    (avgH1H2Db !== null && avgH1H2Db >= 10.5 && (avgHnrDb === null || avgHnrDb < 16.8));
  const isCollapse = worstBreath.dropCollapse >= 0.35 || worstBreath.pitchSag >= 0.45;
  const isOverPush = worstBreath.overPush >= 0.45;

  let breathBadge, breathTip, breathStatus;
  if (isBreathy) {
    breathStatus = 'issue';
    breathBadge = t(`声门漏气 · HNR ${avgHnrDb ?? worstBreath.s.avgHnrDb} dB`, `Breathy · HNR ${avgHnrDb ?? worstBreath.s.avgHnrDb} dB`);
    breathTip = t(
      '声带闭合偏松、气流漏出明显。先做「嗯」轻哼找声带轻碰感，用均匀细气流带出声音，别叹气式发声。',
      'Audible air leak & loose vocal fold closure. Hum softly on "mm" first to feel clean fold contact, then carry the phrase on steady airflow.'
    );
  } else if (isCollapse) {
    breathStatus = 'warn';
    const dStr = worstBreath.s.change != null ? `${worstBreath.s.change > 0 ? '+' : ''}${worstBreath.s.change.toFixed(1)} dB` : `${worstBreath.s.drift}¢`;
    breathBadge = t(`尾音气垮 · ${dStr}`, `Ending drop · ${dStr}`);
    breathTip = t(
      '长音后段支撑泄气，音量或音高往下塌。记住「气息吸到哪就从哪里发声」，保持腰腹支撑到最后一个字收完。',
      'Breath support drops before the phrase ends. Initiate sound from where your low breath lands and hold core support through the release.'
    );
  } else if (isOverPush) {
    breathStatus = 'warn';
    breathBadge = t('气压偏冲 · 收轻推气', 'Over-pushed airflow');
    breathTip = t(
      '句尾气息突然冲大，容易把声音顶僵。声音收轻 20%，让气流匀速流出。',
      'Air pressure surges toward the release. Sing ~20% lighter with an even, unforced airstream.'
    );
  } else {
    breathStatus = 'good';
    breathBadge = t(`闭合稳健 · HNR ${avgHnrDb ?? '—'} dB`, `Steady closure · HNR ${avgHnrDb ?? '—'} dB`);
    breathTip = t(
      '声门闭合与气息流速整体稳定，无明显漏气或尾音垮塌。',
      'Clean vocal fold closure and steady breath support across sustained notes.'
    );
  }
  const breathDim = {
    status: breathStatus,
    score: breathScore,
    badge: breathBadge,
    tip: breathTip,
    timestampSec: breathStatus !== 'good' ? Number(worstBreath.s.start.toFixed(2)) : null,
    timestamp: breathStatus !== 'good' ? fmtSec(worstBreath.s.start) : null,
  };

  // ========== 维度 3：共鸣 (Resonance & Placement) ==========
  // 结合歌手共振峰 2.5–3.4kHz 聚能比、聚焦度 sfFocusDb、频谱重心 centroidHz 与 LPC F1/F2
  const hasRichSingersFormant = avgSfDb !== null && avgSfDb >= -18.5 && (avgSfFocusDb === null || avgSfFocusDb >= 2.2) && (avgHnrDb === null || avgHnrDb >= 14.0);
  const isMuffledDark = (avgCentroidHz !== null && avgCentroidHz < 720) || (avgSfDb !== null && avgSfDb < -26.5 && (avgF2 === null || avgF2 < 1450));
  const isSpreadHarsh = (avgHarshDb !== null && avgHarshDb > -14.5) && (avgSfFocusDb !== null && avgSfFocusDb < 1.2);

  let resStatus, resScore, resBadge, resTip, resTs = null;
  if (hasRichSingersFormant) {
    resStatus = 'good';
    resScore = clamp(Math.round(86 + clamp((avgSfFocusDb ?? 4) * 1.4, 0, 10)), 84, 97);
    resBadge = t(`明亮集中 · 3kHz芯 ${avgSfDb} dB`, `Focused Ring · ${avgSfDb} dB`);
    resTip = t(
      `2.5–3.4 kHz 歌手共振峰聚焦良好${avgF1 && avgF2 ? `（F1 ${avgF1} / F2 ${avgF2} Hz）` : ''}，声音有穿透力且不炸耳。`,
      `Strong, focused 2.5–3.4 kHz singer's formant${avgF1 && avgF2 ? ` (F1 ${avgF1} / F2 ${avgF2} Hz)` : ''} — clear ring without harsh spread.`
    );
  } else if (isMuffledDark) {
    resStatus = 'warn';
    resScore = clamp(Math.round(70 - Math.max(0, 720 - (avgCentroidHz || 600)) * 0.05), 48, 76);
    const darkestSpan = spans.reduce((a, b) => ((b.avgCentroidHz || 9999) < (a.avgCentroidHz || 9999) ? b : a), spans[0]);
    resTs = Number(darkestSpan.start.toFixed(2));
    resBadge = t(`共鸣偏闷靠后 · 重心 ${avgCentroidHz ?? '—'} Hz`, `Dark / Back · ${avgCentroidHz ?? '—'} Hz`);
    resTip = t(
      '声音压在咽后壁、高频芯偏少，听感发暗发闷。把声音位置轻轻挂在鼻梁上，先哼「嗯」再打开元音。',
      'Tone sits back in the throat with low ring energy. Hang vocal placement lightly on the bridge of your nose — hum "mm" then open cleanly.'
    );
  } else if (isSpreadHarsh) {
    resStatus = 'issue';
    resScore = clamp(Math.round(64 - Math.max(0, (avgHarshDb ?? -12) + 14) * 2.2), 38, 72);
    const brightestSpan = spans.reduce((a, b) => ((b.avgHarshDb ?? -40) > (a.avgHarshDb ?? -40) ? b : a), spans[0]);
    resTs = Number(brightestSpan.start.toFixed(2));
    resBadge = t(`扁白发散 · 宽带偏刺`, `Spread / Splaty Tone`);
    resTip = t(
      '2.2–5 kHz 呈宽带发散刺耳而非集中面罩芯，像扁着嘴喊唱。嘴型纵向立起来，用轻微“哭泣”表情留出腔体空间。',
      'Broad upper-mid harshness instead of focused mask ring. Tall vertical vowel shape + subtle "cry" expression creates resonant space.'
    );
  } else {
    resStatus = 'good';
    resScore = 82;
    resBadge = t(`共鸣均衡 · ${avgF1 && avgF2 ? `F1 ${avgF1}/F2 ${avgF2}` : `重心 ${avgCentroidHz ?? '—'} Hz`}`, `Balanced · ${avgF1 && avgF2 ? `F1 ${avgF1}/F2 ${avgF2}` : `${avgCentroidHz ?? '—'} Hz`}`);
    resTip = t(
      '共鸣腔体分布较自然。想更有立体穿透力，可在保持放松前提下把焦点轻挂鼻梁。',
      'Natural resonance balance. For extra effortless projection, lightly focus tone toward the nasal bridge.'
    );
  }
  const resonanceDim = {
    status: resStatus,
    score: resScore,
    badge: resBadge,
    tip: resTip,
    timestampSec: resTs,
    timestamp: resTs != null ? fmtSec(resTs) : null,
  };

  // ========== 维度 4：喉位 (Larynx Height & Strain —— 解耦歌手共振峰，绝不冤枉明亮混声！) ==========
  const minMidi = Math.min(...spans.map((s) => s.mid));
  const maxMidi = Math.max(...spans.map((s) => s.mid));
  const pitchSpanSt = maxMidi - minMidi;

  // 计算音高上行时的共振峰整体抬升斜率（同源物理：喉位上提 -> 声道变短 -> F1/F2 同步上漂）
  let formantRiseHz = 0;
  if (pitchSpanSt >= 3.0) {
    const lowHalf = spans.filter((s) => s.mid <= minMidi + pitchSpanSt * 0.45 && Number.isFinite(s.avgF2));
    const highHalf = spans.filter((s) => s.mid >= maxMidi - pitchSpanSt * 0.45 && Number.isFinite(s.avgF2));
    if (lowHalf.length && highHalf.length) {
      formantRiseHz = Math.round(median(highHalf.map((s) => s.avgF2)) - median(lowHalf.map((s) => s.avgF2)));
    }
  }

  // 逐音符段计算真实喉位挤卡风险（重点：如果 2.5-3.4kHz 是健康聚焦的歌手共振峰 + 高 HNR + 低 Jitter，直接抵消高频惩罚！）
  const upperCut = Math.max(58, maxMidi - 4.0);
  const strainSpans = spans.map((s) => {
    const isHealthyRing = Number.isFinite(s.avgSfFocusDb) && s.avgSfFocusDb >= 2.2 && (s.avgHnrDb ?? 16) >= 14.5 && (s.jitterPct ?? 0.5) < 1.1;
    const broadbandHarsh = Number.isFinite(s.avgHarshDb)
      ? clamp(((s.avgHarshDb + 15.5) / 12) * (isHealthyRing ? 0.15 : 1.0), 0, 1)
      : 0;
    const pressedGlottis = Number.isFinite(s.avgH1H2Db) && s.avgH1H2Db < -3.0 && !isHealthyRing
      ? clamp((-3.0 - s.avgH1H2Db) / 8.0, 0, 1)
      : 0;
    const jitterRisk = Number.isFinite(s.jitterPct) && s.jitterPct > 0.95 ? clamp((s.jitterPct - 0.95) / 1.8, 0, 1) : 0;
    const highZoneBoost = s.mid >= upperCut && broadbandHarsh > 0.25 ? 0.22 : 0;
    const risePenalty = formantRiseHz > 280 && !isHealthyRing ? clamp((formantRiseHz - 280) / 520, 0, 0.45) : 0;
    const risk = clamp(broadbandHarsh * 0.46 + pressedGlottis * 0.24 + jitterRisk * 0.30 + highZoneBoost + risePenalty, 0, 1);
    return { s, risk, isHealthyRing, broadbandHarsh, pressedGlottis, jitterRisk };
  });
  const worstStrain = strainSpans.reduce((a, b) => (b.risk > a.risk ? b : a), strainSpans[0]);
  const meanStrain = mean(strainSpans.map((x) => x.risk));
  const larynxScore = clamp(Math.round(95 - (meanStrain * 0.5 + worstStrain.risk * 0.5) * 60), 30, 97);

  let larynxStatus, larynxBadge, larynxTip, larynxTs = null;
  if (worstStrain.risk >= 0.45 || larynxScore < 68) {
    larynxStatus = 'issue';
    larynxTs = Number(worstStrain.s.start.toFixed(2));
    larynxBadge = t(
      `喉位偏紧/挤卡${formantRiseHz > 260 ? ` · F2 +${formantRiseHz}Hz` : ''}`,
      `Tight / High Larynx${formantRiseHz > 260 ? ` · F2 +${formantRiseHz}Hz` : ''}`
    );
    larynxTip = t(
      `在 ${fmtSec(worstStrain.s.start)}（${noteName(worstStrain.s.mid, lang)}）检测到高频宽带挤压或微抖动升高。先放松下巴肩膀，用轻微“哭泣”表情让喉咙自然打开，声音收轻 30%。`,
      `Vocal squeeze / elevated larynx tension near ${fmtSec(worstStrain.s.start)} (${noteName(worstStrain.s.mid, lang)}). Relax jaw, use a subtle "cry" expression to drop the larynx, and sing 30% lighter.`
    );
  } else if (isMuffledDark && (avgShimmerDb ?? 0) > 1.2) {
    larynxStatus = 'warn';
    larynxTs = resTs;
    larynxBadge = t('喉位略压/偏沉', 'Slightly Depressed / Heavy');
    larynxTip = t(
      '声音偏闷重，可能有刻意压喉根的倾向。不要硬压喉结，保持说话般自然中立喉位。',
      'Tone sounds slightly swallowed/depressed. Avoid forcing the larynx down — keep a neutral speaking posture.'
    );
  } else if (worstStrain.risk >= 0.26) {
    larynxStatus = 'warn';
    larynxTs = Number(worstStrain.s.start.toFixed(2));
    larynxBadge = t('高音微紧 · 需减力', 'Mild High-Note Tension');
    larynxTip = t(
      `在 ${fmtSec(worstStrain.s.start)} 高音处略有发力顶紧迹象。提前吸气并缩小音量，避免靠喉咙硬顶。`,
      `Mild effort creeping in around ${fmtSec(worstStrain.s.start)}. Dial back volume before the peak note.`
    );
  } else {
    larynxStatus = 'good';
    larynxBadge = hasRichSingersFormant
      ? t('喉位松弛 · 明亮混声', 'Relaxed · Resonant Mix')
      : t('喉位稳定放松', 'Neutral & Relaxed');
    larynxTip = t(
      '共振峰与声带微抖动稳定，未见明显挤卡或硬顶（含自由唱元音变化，可点 AI 深度听诊复核）。',
      'Formants and vocal jitter stay clean and stable — no clear squeeze detected (use AI Listen to double-check across lyrics).'
    );
  }
  const larynxDim = {
    status: larynxStatus,
    score: larynxScore,
    badge: larynxBadge,
    tip: larynxTip,
    timestampSec: larynxTs,
    timestamp: larynxTs != null ? fmtSec(larynxTs) : null,
  };

  // ========== 维度 5：换声 (Register & Passaggio) ==========
  const registerEvents = detectRegisterTransitions(spans, take?.allFrames || frames, lang);
  const displayRange = pitchReport?.vocalRange || take.range;
  const topEvent = registerEvents[0] || null;
  const touchedPassaggio = maxMidi >= 62 || pitchSpanSt >= 5.5; // D4 及以上或跨度 >= 5.5 半音
  const pullingChest = !topEvent && touchedPassaggio && worstStrain.risk >= 0.45 && (avgH1H2Db !== null && avgH1H2Db < -1.5);

  let regStatus, regScore, regBadge, regTip, regTs = null;
  if (topEvent) {
    regStatus = topEvent.type === 'break_flip' ? 'issue' : 'warn';
    regScore = clamp(Math.round(86 - topEvent.severity * 16), 36, 78);
    regTs = topEvent.timestampSec;
    regBadge = topEvent.type === 'break_flip'
      ? t(`换声断层 · ${topEvent.fromNote}→${topEvent.toNote}`, `Register Break · ${topEvent.fromNote}→${topEvent.toNote}`)
      : t(`音色突变 · ${topEvent.fromNote}→${topEvent.toNote}`, `Timbre Shift · ${topEvent.fromNote}→${topEvent.toNote}`);
    regTip = t(
      `在 ${topEvent.timestamp} 从 ${topEvent.fromNote} 到 ${topEvent.toNote} 出现明显声区断层（H1-H2 跃变 ${topEvent.h1h2Jump > 0 ? '+' : ''}${topEvent.h1h2Jump} dB）。用「呜」轻声滑过这组音，声音轻 30% 提前混入头声。`,
      `Noticeable register flip at ${topEvent.timestamp} (${topEvent.fromNote}→${topEvent.toNote}, H1-H2 jump ${topEvent.h1h2Jump > 0 ? '+' : ''}${topEvent.h1h2Jump} dB). Glide gently across this bridge on "oo" 30% lighter.`
    );
  } else if (pullingChest) {
    regStatus = 'warn';
    regScore = 66;
    regTs = Number(worstStrain.s.start.toFixed(2));
    regBadge = t(`真声硬扯 · 未入混声`, 'Pulling Chest Weight');
    regTip = t(
      `高音区（${noteName(maxMidi, lang)}）仍保持厚重真声硬顶。提前半音减轻音量、用哭腔+鼻梁位置把真声柔顺过渡进混声。`,
      `Heavy chest weight carried up to ${noteName(maxMidi, lang)}. Thin out volume earlier using cry + nasal placement to enter mix.`
    );
  } else if (!touchedPassaggio) {
    regStatus = 'good';
    regScore = 88;
    regBadge = t('中音舒适区 · 衔接稳', 'Mid Range · Smooth');
    regTip = t(
      `本次音域（${displayRange}）主要在中低舒适区，过渡平稳；若要专项测换声点，请上行唱到更高音区。`,
      `Stay mostly in mid comfort range (${displayRange}) with smooth continuity. Sing higher to stress-test your passaggio.`
    );
  } else {
    regStatus = 'good';
    regScore = 90;
    regBadge = t('换声平滑 · 混声连贯', 'Smooth Connected Mix');
    regTip = t(
      `跨音区（${displayRange}）过渡连贯，未见突然翻假声或音色断崖塌陷。`,
      `Smooth register connection across ${displayRange} without sudden cracks or tone drops.`
    );
  }
  const registerDim = {
    status: regStatus,
    score: regScore,
    badge: regBadge,
    tip: regTip,
    timestampSec: regTs,
    timestamp: regTs != null ? fmtSec(regTs) : null,
  };

  // 决定最优先攻克的 1 个核心问题（供主界面 vFocus 一眼呈现）
  const priorityOrder = [
    { key: 'pitch', name: t('音准', 'Pitch'), d: pitchDim },
    { key: 'larynx', name: t('喉位', 'Larynx'), d: larynxDim },
    { key: 'breath', name: t('气息', 'Breath'), d: breathDim },
    { key: 'register', name: t('换声', 'Register'), d: registerDim },
    { key: 'resonance', name: t('共鸣', 'Resonance'), d: resonanceDim },
  ];
  const topIssueDim = priorityOrder.find((x) => x.d.status === 'issue') || priorityOrder.find((x) => x.d.status === 'warn') || null;
  const focusHeadline = topIssueDim
    ? t(`优先攻克【${topIssueDim.name}】· ${topIssueDim.d.badge}`, `Focus on ${topIssueDim.name} · ${topIssueDim.d.badge}`)
    : t('5 维声学整体均衡稳健 · 可尝试更高难度乐句', 'All 5 vocal dimensions look balanced · Try a harder phrase');

  return {
    ready: true,
    focusHeadline,
    topFocusKey: topIssueDim?.key || 'balanced',
    dimensions: {
      pitch: pitchDim,
      breath: breathDim,
      resonance: resonanceDim,
      larynx: larynxDim,
      register: registerDim,
    },
    metrics: {
      avgHnrDb,
      avgH1H2Db,
      avgSingersFormantDb: avgSfDb,
      avgSfFocusDb,
      avgHarshDb,
      avgCentroidHz,
      avgF1,
      avgF2,
      avgF3,
      formantRiseHz,
      avgJitterPct,
      avgShimmerDb,
      avgAirRatioDb,
      registerBreakCount: registerEvents.length,
    },
    registerEvents,
  };
}
