// VocoFix v143 — 多候选 pYIN + 跨帧 Viterbi 八度追踪 + 稳健音域过滤 + 双语自适应记谱 (zh=C3 / en=C4) + 5 维声学显微镜引擎
import { computeSpanPerturbation, evaluateFiveVocalDimensions } from './vocal-acoustics.js?v=145';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

// 双语自适应音名制：默认/英文采用国际科学记谱 (SPN, 中央C=C4=261.63Hz)；中文采用中国声乐记谱 (中央C=C3=261.63Hz)
export function noteName(m, lang = 'en') {
  const i = Math.round(m);
  const zh = String(lang || '').toLowerCase().startsWith('zh');
  return NOTE_NAMES[((i % 12) + 12) % 12] + (Math.floor(i / 12) - (zh ? 2 : 1));
}

export function formatRangeLabel(lowMidi, highMidi, lang = 'en') {
  if (!Number.isFinite(lowMidi) || !Number.isFinite(highMidi) || lowMidi <= 0 || highMidi <= 0) return '—';
  const lo = noteName(lowMidi, lang);
  const hi = noteName(highMidi, lang);
  return lo === hi ? lo : `${lo} – ${hi}`;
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
export const centsFrom = (midi, goal) => 100 * (midi - (goal ?? Math.round(midi)));

function fmtSec(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem < 10 ? '0' : ''}${rem.toFixed(1)}`;
}

// 跨帧 Viterbi 动态规划八度追踪：消除单帧偶发 +12 / -12 半音八度跳变与 1-2 帧孤立毛刺
function viterbiTrackOctave(frames, maxGapSec = 0.24) {
  const n = frames.length;
  if (!n) return frames;

  // 将连续有声帧（间隔 <= maxGapSec）切分为独立乐句链分别求解最优状态路径
  let seg = [];
  const solveSegment = (idxs) => {
    if (idxs.length < 2) return;
    const statesList = idxs.map((idx) => {
      const f = frames[idx];
      if (Array.isArray(f.candidates) && f.candidates.length) return f.candidates;
      return [{ midi: f.midi, clarity: f.clarity ?? 0.85, score: f.clarity ?? 0.85 }];
    });

    const dp = [];
    const back = [];
    dp.push(statesList[0].map((s) => s.score));
    back.push(statesList[0].map(() => -1));

    for (let k = 1; k < idxs.length; k++) {
      const dt = Math.max(0.02, frames[idxs[k]].t - frames[idxs[k - 1]].t);
      // 间隔越长（如短辅音停顿），跳进惩罚适当放松，不误伤真实换气跳进
      const gapScale = dt <= 0.06 ? 1.0 : Math.max(0.45, 1.0 - (dt - 0.06) * 2.5);
      const prevStates = statesList[k - 1];
      const curStates = statesList[k];
      const curDp = new Array(curStates.length).fill(-Infinity);
      const curBack = new Array(curStates.length).fill(0);

      for (let j = 0; j < curStates.length; j++) {
        const curM = curStates[j].midi;
        let bestScore = -Infinity;
        let bestPrev = 0;
        for (let i = 0; i < prevStates.length; i++) {
          const prevM = prevStates[i].midi;
          const d = Math.abs(curM - prevM);
          let penalty = 0;
          if (Math.abs(d - 12) <= 1.5) {
            penalty = 0.62 * gapScale;
          } else if (Math.abs(d - 24) <= 1.8) {
            penalty = 0.78 * gapScale;
          } else if (d <= 3.5) {
            penalty = 0.012 * d;
          } else if (d <= 7.5) {
            penalty = (0.045 + 0.015 * (d - 3.5)) * gapScale;
          } else {
            penalty = (0.20 + 0.028 * (d - 7.5)) * gapScale;
          }
          const candTotal = dp[k - 1][i] + curStates[j].score - penalty;
          if (candTotal > bestScore) {
            bestScore = candTotal;
            bestPrev = i;
          }
        }
        curDp[j] = bestScore;
        curBack[j] = bestPrev;
      }
      dp.push(curDp);
      back.push(curBack);
    }

    // 回溯全局最优路径
    const lastDp = dp[dp.length - 1];
    let bestIdx = 0;
    for (let j = 1; j < lastDp.length; j++) {
      if (lastDp[j] > lastDp[bestIdx]) bestIdx = j;
    }
    const chosen = new Array(idxs.length);
    for (let k = idxs.length - 1; k >= 0; k--) {
      chosen[k] = statesList[k][bestIdx];
      bestIdx = back[k][bestIdx];
    }

    for (let k = 0; k < idxs.length; k++) {
      const f = frames[idxs[k]];
      const pick = chosen[k];
      if (pick && pick.clarity >= 0.72) {
        f.midi = pick.midi;
        f.clarity = pick.clarity;
      } else {
        f.midi = -1;
      }
    }
  };

  for (let i = 0; i < n; i++) {
    const f = frames[i];
    const hasCand = (Array.isArray(f.candidates) && f.candidates.length > 0) || (Number.isFinite(f.midi) && f.midi > 0);
    if (!hasCand) {
      solveSegment(seg);
      seg = [];
      continue;
    }
    if (seg.length && f.t - frames[seg[seg.length - 1]].t > maxGapSec) {
      solveSegment(seg);
      seg = [];
    }
    seg.push(i);
  }
  solveSegment(seg);

  // 清除 1-2 帧孤立八度尖峰毛刺（与左右邻近有声帧均相差 >= 9.5 半音）
  const voicedIdxs = [];
  for (let i = 0; i < n; i++) {
    if (frames[i].midi > 0) voicedIdxs.push(i);
  }
  for (let k = 1; k < voicedIdxs.length - 1; k++) {
    const prevF = frames[voicedIdxs[k - 1]];
    const curF = frames[voicedIdxs[k]];
    const nextF = frames[voicedIdxs[k + 1]];
    if (
      curF.t - prevF.t <= 0.14 &&
      nextF.t - curF.t <= 0.14 &&
      Math.abs(prevF.midi - nextF.midi) <= 3.0 &&
      Math.abs(curF.midi - prevF.midi) >= 9.5 &&
      Math.abs(curF.midi - nextF.midi) >= 9.5
    ) {
      curF.midi = -1;
    }
  }

  return frames;
}

// 稳健「本段音域」计算：过滤极短气息/爆破杂音(<0.22s)、低清晰度伪音高、低电平底噪及孤立八度离群毛刺
function computeRobustRange(spans) {
  if (!spans.length) return { lowMidi: 0, highMidi: 0, usedSpans: [] };

  const rmsList = spans.map((s) => s.medRms).filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  const primaryRms = rmsList.length ? quantile(rmsList, 0.85) : 0;

  // 第一层：时长 >= 0.22s、平均清晰度 >= 0.82、音量在主声 -18.4 dB 以内
  let trusted = spans.filter((s) => {
    const dur = s.end - s.start;
    const okDur = dur >= 0.22;
    const okClarity = (s.avgClarity ?? 0.85) >= 0.82;
    const okLevel = primaryRms <= 0 || !Number.isFinite(s.medRms) || s.medRms >= primaryRms * 0.12;
    return okDur && okClarity && okLevel;
  });

  if (!trusted.length) {
    trusted = spans.filter((s) => (s.avgClarity ?? 0.85) >= 0.80);
  }
  if (!trusted.length) trusted = spans.slice();

  // 第二层：剥离孤立短暂离群毛刺（< 0.45s 且与次极端音段悬空相差 >= 9.5 半音）
  const sorted = trusted.slice().sort((a, b) => a.mid - b.mid);
  while (sorted.length >= 3) {
    const first = sorted[0];
    const second = sorted[1];
    if (first.end - first.start < 0.45 && second.mid - first.mid >= 9.5) {
      sorted.shift();
      continue;
    }
    break;
  }
  while (sorted.length >= 3) {
    const last = sorted[sorted.length - 1];
    const prev = sorted[sorted.length - 2];
    if (last.end - last.start < 0.45 && last.mid - prev.mid >= 9.5) {
      sorted.pop();
      continue;
    }
    break;
  }

  return {
    lowMidi: sorted[0].mid,
    highMidi: sorted[sorted.length - 1].mid,
    usedSpans: sorted,
  };
}

// 1. 过滤孤立毛刺、保留真实停顿，按稳态音符段切分（绝不按 1 秒硬求平均）
export function measureTake(frames, duration, source = 'mic', hop = 0.04) {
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
    const medRms = levels.length ? median(levels) : 0;
    const change = levels.length === f.length ? db(median(levels.slice(-part)) / median(levels.slice(0, part))) : null;

    const hnrs = f.map((p) => p.hnrDb).filter((v) => Number.isFinite(v));
    const harshes = f.map((p) => p.harshDb).filter((v) => Number.isFinite(v));
    const clarities = f.map((p) => p.clarity).filter((v) => Number.isFinite(v));
    const h1h2s = f.map((p) => p.h1h2Db).filter((v) => Number.isFinite(v));
    const sfs = f.map((p) => p.singersFormantDb).filter((v) => Number.isFinite(v));
    const sfFocuses = f.map((p) => p.sfFocusDb).filter((v) => Number.isFinite(v));
    const centroids = f.map((p) => p.centroidHz).filter((v) => Number.isFinite(v) && v > 0);
    const f1s = f.map((p) => p.f1).filter((v) => Number.isFinite(v));
    const f2s = f.map((p) => p.f2).filter((v) => Number.isFinite(v));
    const f3s = f.map((p) => p.f3).filter((v) => Number.isFinite(v));
    const pert = computeSpanPerturbation(f);

    spans.push({
      start,
      end,
      mid,
      medRms,
      width,
      drift,
      change,
      avgHnrDb: hnrs.length ? Number(median(hnrs).toFixed(1)) : null,
      avgHarshDb: harshes.length ? Number(median(harshes).toFixed(1)) : null,
      avgClarity: clarities.length ? Number(mean(clarities).toFixed(2)) : 0.85,
      avgH1H2Db: h1h2s.length ? Number(median(h1h2s).toFixed(1)) : null,
      avgSingersFormantDb: sfs.length ? Number(median(sfs).toFixed(1)) : null,
      avgSfFocusDb: sfFocuses.length ? Number(median(sfFocuses).toFixed(1)) : null,
      avgCentroidHz: centroids.length ? Math.round(median(centroids)) : null,
      avgF1: f1s.length ? Math.round(median(f1s)) : null,
      avgF2: f2s.length ? Math.round(median(f2s)) : null,
      avgF3: f3s.length ? Math.round(median(f3s)) : null,
      jitterPct: pert.jitterPct,
      shimmerDb: pert.shimmerDb,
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
  const robust = computeRobustRange(spans);
  const lowMidi = usable ? robust.lowMidi : 0;
  const highMidi = usable ? robust.highMidi : 0;
  const range = usable ? formatRangeLabel(lowMidi, highMidi, 'en') : '—';

  const hnrSpans = spans.filter((s) => Number.isFinite(s.avgHnrDb));
  const harshSpans = spans.filter((s) => Number.isFinite(s.avgHarshDb));
  const avgHnrDb = hnrSpans.length ? Number(mean(hnrSpans.map((s) => s.avgHnrDb)).toFixed(1)) : null;
  const avgHarshDb = harshSpans.length ? Number(mean(harshSpans.map((s) => s.avgHarshDb)).toFixed(1)) : null;

  return {
    spans,
    pool,
    allFrames: frames,
    source,
    usable,
    lowMidi,
    highMidi,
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

// 2. 构建无水分 0-100 真实声学显微镜报告 + 供云端 Gemini 联合听音的声学体检单（全面按 lang 自适应 C3/C4 记谱）
export function buildLocalCoachReport(take, lang = 'zh', goal = null, melody = null) {
  const zh = String(lang || '').toLowerCase().startsWith('zh');
  const t = (a, b) => (zh ? a : b);
  const {
    pool = [],
    spans = [],
    usable = false,
    lowMidi = 0,
    highMidi = 0,
    range = '—',
    stats = {},
    voiced = 0,
    avgHnrDb = null,
    avgHarshDb = null,
  } = take || {};

  const vocalRange = usable
    ? (lowMidi > 0 && highMidi > 0 ? formatRangeLabel(lowMidi, highMidi, lang) : range)
    : '—';
  const notationStandard = zh ? '声乐记谱 (中央C = C3 = 261.63 Hz)' : 'SPN (Middle C = C4 = 261.63 Hz)';

  const report = {
    version: 4,
    mode: 'dsp-microscope',
    goal,
    lowMidi: usable ? lowMidi : 0,
    highMidi: usable ? highMidi : 0,
    vocalRange,
    notationStandard,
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
    reference: goal === null ? t('最近半音', 'Nearest semitone') : noteName(goal, lang),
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

  const useMelody = goal === null && !!melody?.spans?.length;
  const shift = useMelody ? melody.spans[0].start - spans[0].start : 0;
  const target = (p) => (useMelody ? melody.spans.find((s) => s.start <= p.t + shift && p.t + shift < s.end)?.mid : goal ?? Math.round(p.midi));
  report.reference = useMelody ? t('示范旋律', 'Guide melody') : report.reference;
  report.rows = spans.map((s) => {
    const refs = s.frames.map(target).filter(Number.isFinite);
    const ref = refs.length ? median(refs) : null;
    return {
      start: s.start,
      end: s.end,
      mid: s.mid,
      ref,
      cents: ref === null ? null : Math.round(100 * (s.mid - ref)),
      avgHnrDb: s.avgHnrDb,
      avgHarshDb: s.avgHarshDb,
    };
  });
  const offsets = pool.filter((p) => Number.isFinite(target(p))).map((p) => 100 * (p.midi - target(p)));
  const coverage = offsets.length / pool.length;
  const matched = offsets.length * take.hop;
  const enough = matched >= 1 && coverage >= 0.5 && stats.voicedRatio >= 10;
  report.comparable = enough;
  if (enough) {
    report.avgCents = Math.round(mean(offsets));
    report.absCents = Math.round(mean(offsets.map(Math.abs)));
    report.within = Math.round((100 * offsets.filter((c) => Math.abs(c) <= 25).length) / offsets.length);
    report.overallScore = report.scores.pitchAccuracy = report.within;
  }
  const held = spans.filter((s) => s.end - s.start >= 1).sort((a, b) => (b.end - b.start) - (a.end - a.start))[0];
  const leaps = spans
    .slice(1)
    .map((b, i) => ({ a: spans[i], b }))
    .filter(({ a, b }) => b.start - a.end <= 0.081 && Math.abs(a.mid - b.mid) >= 2.5 && Math.min(a.end - a.start, b.end - b.start) >= 0.19);
  report.held = held ? +(held.end - held.start).toFixed(1) : null;
  report.longWidth = held?.width ?? null;
  report.levelChange = held?.change == null ? null : +held.change.toFixed(1);
  report.leaps = leaps.length;
  const add = (s, key, badge, title, why) => {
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

  const row = report.rows.filter((r) => r.cents !== null).sort((a, b) => Math.abs(b.cents) - Math.abs(a.cents))[0];
  if (row && enough) {
    add(
      row,
      'pitch',
      t('音高回听', 'Pitch check'),
      noteName(row.mid, lang) + ' · ' + sign(row.cents) + '¢',
      t('本段相对 ' + noteName(row.ref, lang) + ' 的中位偏差。先听目标音，再唱同一句。', 'Median offset from ' + noteName(row.ref, lang) + '. Listen first and repeat.')
    );
  }
  if (held) {
    add(
      held,
      'hold',
      t('长音', 'Sustain'),
      report.held + ' s · ' + held.width + '¢',
      t('中间 80% 音高跨度。对比起音和尾音，颤音也会扩大跨度。', 'Middle 80% pitch spread. Compare onset and release. Vibrato increases this value.')
    );
  }
  for (const { a, b } of leaps.slice(0, 2)) {
    add(
      { start: a.end - 0.18, end: b.start + 0.18 },
      'jump',
      t('跳进', 'Leap'),
      noteName(a.mid, lang) + ' → ' + noteName(b.mid, lang),
      t('回听音与音之间是否连贯。跳进不代表发生换声。', 'Listen for continuity. A leap alone does not establish a register change.')
    );
  }
  const fiveDim = evaluateFiveVocalDimensions(take, report, lang);
  report.fiveDim = fiveDim;
  const context = useMelody
    ? t('按首个稳定音对齐示范，请保持相同速度。', 'Aligned at the first stable note. Match the guide tempo.')
    : goal === null
      ? t('自由演唱仅比较最近半音，不能判断是否唱对原曲。', 'Free mode checks the nearest semitone only, not the song melody.')
      : t('整段按单一目标音 ' + report.reference + ' 计算。', 'Compared with one target note, ' + report.reference + '.');
  report.coachSummary =
    context +
    ' ' +
    (enough
      ? t('可比 ' + matched.toFixed(1) + ' 秒，平均绝对偏差 ' + report.absCents + '¢。', 'Compared ' + matched.toFixed(1) + ' s, mean absolute deviation ' + report.absCents + '¢.')
      : t('可比片段不足，请清唱 5–20 秒再试。', 'Insufficient overlap. Try 5–20 seconds of solo voice.')) +
    ' ' +
    t(
      '已基于共振峰、H1-H2 与谐噪比完成 5 维端侧初诊；点下方「AI 声乐老师深度听诊」可结合原声逐词复核。',
      '5D local acoustic screening ready (formants, H1-H2 & HNR). Tap AI Vocal Coach below for full word-level listening.'
    );
  if (enough) {
    report.primaryDrill = {
      id: 'wakeup',
      name: t('复唱与对比', 'Repeat and compare'),
      steps: [
        t('回听标记处，轻声哼唱同一乐句。', 'Replay the marked section and hum it gently.'),
        t('保持相同速度再录一次，对比音高曲线。', 'Record at the same tempo and compare pitch traces.'),
      ],
    };
  }

  report.acousticDigest = {
    durationSec: Number((take.duration || 0).toFixed(1)),
    voicedSec: Number(voiced.toFixed(2)),
    vocalRange,
    notationStandard,
    reference: report.reference,
    inTunePercent: report.within,
    avgCents: report.avgCents,
    absAvgCents: report.absCents,
    avgHnrDb,
    avgHarshDb,
    fiveDimMetrics: fiveDim.metrics,
    fiveDimLocalFindings: {
      pitch: fiveDim.dimensions.pitch.badge,
      breath: fiveDim.dimensions.breath.badge,
      resonance: fiveDim.dimensions.resonance.badge,
      larynx: fiveDim.dimensions.larynx.badge,
      register: fiveDim.dimensions.register.badge,
    },
    registerEvents: fiveDim.registerEvents.slice(0, 4),
    localScores: report.scores,
    noteSpans: spans.slice(0, 12).map((s) => ({
      t: `${s.start.toFixed(1)}s-${s.end.toFixed(1)}s`,
      note: noteName(s.mid, lang),
      cents: report.rows[spans.indexOf(s)].cents,
      driftCents: s.drift,
      levelChangeDb: s.change == null ? null : Number(s.change.toFixed(1)),
      hnrDb: s.avgHnrDb,
      harshDb: s.avgHarshDb,
      h1h2Db: s.avgH1H2Db,
      sfDb: s.avgSingersFormantDb,
      sfFocusDb: s.avgSfFocusDb,
      f1: s.avgF1,
      f2: s.avgF2,
      jitterPct: s.jitterPct,
    })),
  };

  return report;
}

// 3. 统一 40ms 离线等步长精扫（自动挑选最强声道 + pYIN 多候选 + 跨帧 Viterbi 八度平滑 + 严密静音底噪门限）
export function scanRecording(audio, detector, maxSeconds=30) {
  const sr = audio.sampleRate;
  const stride = Math.max(1, Math.round(sr / 16000));
  const len = Math.min(audio.length, Math.floor(maxSeconds * sr));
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
    const res = detector(a, sr / stride, { minFreq: 59, maxFreq: 2200, minRms: 0.0025, threshold: 0.18 });
    let power = 0;
    for (let j = i; j < i + size * stride; j++) power += channel[j] ** 2;
    const rms = Math.sqrt(power / (size * stride));
    const hasPitch = res.freq > 0 && res.clarity >= 0.78;
    const midi = hasPitch ? 69 + 12 * Math.log2(res.freq / 440) : -1;
    const candidates = hasPitch && Array.isArray(res.candidates) && res.candidates.length
      ? res.candidates.filter((c) => c.clarity >= 0.72)
      : [];
    frames.push({
      t: i / sr,
      midi,
      rms,
      clarity: res.clarity ?? 0,
      candidates,
      hnrDb: midi > 0 ? res.hnrDb ?? null : null,
      harshDb: midi > 0 ? res.harshDb ?? null : null,
      airRatioDb: midi > 0 ? res.airRatioDb ?? null : null,
      centroidHz: midi > 0 ? res.centroidHz ?? 0 : 0,
      h1h2Db: midi > 0 ? res.h1h2Db ?? null : null,
      singersFormantDb: midi > 0 ? res.singersFormantDb ?? null : null,
      sfFocusDb: midi > 0 ? res.sfFocusDb ?? null : null,
      spectralTiltDb: midi > 0 ? res.spectralTiltDb ?? null : null,
      f1: midi > 0 ? res.f1 ?? null : null,
      f2: midi > 0 ? res.f2 ?? null : null,
      f3: midi > 0 ? res.f3 ?? null : null,
    });
  }

  // 先屏蔽底噪与混响尾巴，再执行跨帧 Viterbi 八度平滑，防止静音底噪拉偏路径
  const levels = frames.map((p) => p.rms).sort((a, b) => a - b);
  const floor = Math.max(0.0025, (quantile(levels, 0.9) || 0) * 0.04);
  frames.forEach((p) => {
    if (p.rms < floor) {
      p.midi = -1;
      p.candidates = [];
    }
  });

  viterbiTrackOctave(frames, 0.24);

  // 统一清理被门限或 Viterbi 剔除的无效帧附带特征，并释放中间 candidates 数组节省内存
  frames.forEach((p) => {
    delete p.candidates;
    if (p.midi <= 0) {
      p.hnrDb = null;
      p.harshDb = null;
      p.h1h2Db = null;
      p.singersFormantDb = null;
      p.sfFocusDb = null;
      p.f1 = null;
      p.f2 = null;
      p.f3 = null;
    }
  });
  return frames;
}
