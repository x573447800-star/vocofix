// VocoFix v129 — 真实分音符段 DSP 声学显微镜 + 0-100 无水分声乐 4 维引擎（完全兼容 v128 测量契约，并输出供 Gemini 联合听音的声学体检单）

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function noteName(m) {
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
export const centsFrom = (midi, goal) => 100 * (midi - (goal ?? Math.round(midi)));

function fmtSec(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem < 10 ? '0' : ''}${rem.toFixed(1)}`;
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
export function buildLocalCoachReport(take, lang = 'zh', goal = null) {
  const zh = String(lang || '').toLowerCase().startsWith('zh');
  const t = (a, b) => (zh ? a : b);
  const { pool = [], spans = [], usable = false, range = '—', stats = {}, voiced = 0, avgHnrDb = null, avgHarshDb = null } = take || {};

  const report = {
    version: 3,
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

  const offsets = pool.map((p) => centsFrom(p.midi, goal));
  report.avgCents = Math.round(mean(offsets));
  report.absCents = Math.round(mean(offsets.map(Math.abs)));
  report.within = Math.round((100 * offsets.filter((x) => Math.abs(x) <= 25).length) / offsets.length);
  report.rows = spans.map((s) => ({
    start: s.start,
    end: s.end,
    mid: s.mid,
    cents: Math.round(centsFrom(s.mid, goal)),
    avgHnrDb: s.avgHnrDb,
    avgHarshDb: s.avgHarshDb,
  }));

  const pitchWidthMean = mean(spans.map((s) => s.width));
  const maxMidi = Math.max(...spans.map((s) => s.mid));
  const upperCut = Math.max(58, maxMidi - 4.5);

  // --- 真实 0-100 声学 4 维打分（彻底取消 75-98 假分保底！） ---
  const pitchScore = clamp(
    Math.round(98 - Math.max(0, report.absCents - 4) * 1.15 - (1 - report.within / 100) * 32 - Math.max(0, pitchWidthMean - 24) * 0.25),
    25,
    98
  );

  // 喉位松弛度：由 2.2-4.5kHz 高频挤压比 + 高音区失稳驱动
  const strainItems = spans.map((s) => {
    const harshScore = Number.isFinite(s.avgHarshDb) ? clamp((s.avgHarshDb + 15) / 14, 0, 1) : 0;
    const wobbleScore = clamp((s.width - 32) / 55, 0, 1);
    const cents = Math.abs(centsFrom(s.mid, goal));
    const highPush = s.mid >= upperCut && cents > 20 ? 0.35 : 0;
    return { s, score: clamp(harshScore * 0.6 + wobbleScore * 0.3 + highPush, 0, 1) };
  });
  const upperStrain = strainItems.filter((x) => x.s.mid >= upperCut);
  const highStrainIdx = mean((upperStrain.length ? upperStrain : strainItems).map((x) => x.score));
  const harshPenalty = avgHarshDb !== null ? Math.max(0, avgHarshDb + 15) * 2.1 : 0;
  const throatScore = clamp(Math.round(95 - highStrainIdx * 42 - harshPenalty), 28, 97);

  // 气息支撑：由持续音内部电平衰减 + 尾音下坠 + 真实 HNR 漏气度驱动
  const long = spans.filter((s) => s.end - s.start >= 0.75).sort((a, b) => b.end - b.start - (a.end - a.start))[0];
  if (long) {
    report.longWidth = long.width;
    report.held = +(long.end - long.start).toFixed(2);
    report.levelChange = long.change == null ? null : Math.round(long.change * 10) / 10;
  }
  const sustainSpans = spans.filter((s) => s.end - s.start >= 0.45);
  const breathItems = (sustainSpans.length ? sustainSpans : spans).map((s) => {
    const dropP = s.change != null && s.change < -3.0 ? clamp((-s.change - 3.0) / 9, 0, 1) : 0;
    const sagP = s.drift < -10 ? clamp((-s.drift - 10) / 26, 0, 1) : 0;
    const airP = Number.isFinite(s.avgHnrDb) && s.avgHnrDb < 15.5 ? clamp((15.5 - s.avgHnrDb) / 8, 0, 1) : 0;
    return { s, score: clamp(dropP * 0.45 + sagP * 0.35 + airP * 0.5, 0, 1) };
  });
  const worstBreath = breathItems.reduce((a, b) => (b.score > a.score ? b : a), breathItems[0]);
  const breathDropIdx = clamp(mean(breathItems.map((x) => x.score)) * 0.55 + worstBreath.score * 0.45, 0, 1);
  const breathyCount = spans.filter((s) => Number.isFinite(s.avgHnrDb) && s.avgHnrDb < 14.5).length;
  const breathinessRatio = spans.length ? breathyCount / spans.length : 0;
  const hnrPenalty = avgHnrDb !== null && avgHnrDb < 16.5 ? (16.5 - avgHnrDb) * 2.8 : 0;
  const breathScore = clamp(Math.round(95 - breathDropIdx * 40 - breathinessRatio * 20 - hnrPenalty), 28, 97);

  // 换声衔接：检测连唱大跳（>= 2.5 半音）与清晰度/HNR 突变
  let jumps = 0;
  const jumpList = [];
  for (let i = 1; i < spans.length; i++) {
    const a = spans[i - 1];
    const b = spans[i];
    if (b.start - a.end > 0.081 || a.end - a.start < 0.19 || b.end - b.start < 0.19) continue;
    const interval = b.mid - a.mid;
    if (Math.abs(interval) < 2.5) continue;
    jumps++;
    const hnrDrop = Number.isFinite(a.avgHnrDb) && Number.isFinite(b.avgHnrDb) ? Math.max(0, a.avgHnrDb - b.avgHnrDb) : 0;
    const landingErr = Math.abs(centsFrom(b.mid, goal));
    jumpList.push({ a, b, interval, hnrDrop, landingErr });
  }
  const jumpInstability = jumpList.length
    ? mean(jumpList.map((j) => clamp((j.landingErr > 16 ? (j.landingErr - 16) / 35 : 0) * 0.6 + (j.hnrDrop > 4 ? (j.hnrDrop - 4) / 8 : 0) * 0.5, 0, 1)))
    : 0.08;
  const blendScore = clamp(Math.round(95 - jumpInstability * 44 - Math.max(0, pitchWidthMean - 26) * 0.35), 30, 97);

  const weightedAvg = pitchScore * 0.32 + throatScore * 0.24 + breathScore * 0.24 + blendScore * 0.20;
  const worstDim = Math.min(pitchScore, throatScore, breathScore, blendScore);
  const overallScore = Math.round(weightedAvg * 0.78 + worstDim * 0.22);
  report.overallScore = overallScore;
  report.scores = {
    pitchAccuracy: pitchScore,
    throatRelaxation: throatScore,
    breathSupport: breathScore,
    registerBlend: blendScore,
  };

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

  // 问题 1：最大音高偏差段（完全保留精确时间戳，便于点击回听）
  const largest = report.rows.reduce((x, y) => (Math.abs(y.cents) > Math.abs(x.cents) ? y : x));
  const ref = goal === null ? noteName(largest.mid) : report.reference;
  const hz = (440 * 2 ** ((largest.mid - 69) / 12)).toFixed(1);
  add(
    largest,
    'pitch',
    Math.abs(largest.cents) <= 15 ? t('音准稳固', 'Pitch Centered') : largest.cents < 0 ? t('音准偏低', 'Flat Pitch') : t('音准偏高', 'Sharp Pitch'),
    `${fmtSec(largest.start)} · ${noteName(largest.mid)} (${sign(largest.cents)}¢ · ${hz} Hz)`,
    Math.abs(largest.cents) <= 15
      ? t(`整段居中率 ${report.within}%（相对 ${ref} 平均误差 ${report.absCents}¢），音高锁定扎实。`, `${report.within}% of notes centered (avg ${report.absCents}¢ error relative to ${ref}).`)
      : t(`该音相对 ${ref} 偏移 ${sign(largest.cents)}¢，全段音准居中率 ${report.within}%。${largest.cents < 0 ? '偏低多因气托变虚或位置后塌。' : '偏高多因进音顶气或喉周偏紧。'}`, `Offset ${sign(largest.cents)}¢ vs ${ref} (${report.within}% centered overall). ${largest.cents < 0 ? 'Flatness usually stems from dropping breath support.' : 'Sharpness often comes from pushing air into a tight throat.'}`)
  );

  // 问题 2：最明显气息/漏气或高频挤压段
  const worstStrain = strainItems.reduce((a, b) => (b.score > a.score ? b : a), strainItems[0]);
  if (breathScore <= throatScore && (long || worstBreath.score > 0.25)) {
    const bs = worstBreath.s;
    const dropStr = bs.change != null ? `${sign(Math.round(bs.change * 10) / 10)} dB` : '';
    add(
      bs,
      'breath',
      breathinessRatio > 0.25 ? t('声带漏气', 'Breathy Tone') : t('尾音气息衰减', 'Breath Drop'),
      `${fmtSec(bs.start)} · ${noteName(bs.mid)}${dropStr ? ` (${dropStr})` : ''}`,
      t(
        `${avgHnrDb !== null ? `平均谐噪比 HNR ${avgHnrDb} dB，` : ''}该长音尾段音高变化 ${sign(bs.drift)}¢${dropStr ? `、电平变化 ${dropStr}` : ''}，建议用稳气托完最后一个字。`,
        `${avgHnrDb !== null ? `Avg HNR ${avgHnrDb} dB. ` : ''}End-to-start pitch drift ${sign(bs.drift)}¢${dropStr ? `, level ${dropStr}` : ''}; keep ribs softly open through the release.`
      )
    );
  } else if (worstStrain.score > 0.22) {
    const ss = worstStrain.s;
    add(
      ss,
      'throat',
      t('高频挤压偏紧', 'Throat Tension'),
      `${fmtSec(ss.start)} · ${noteName(ss.mid)}`,
      t(
        `${ss.avgHarshDb != null ? `2.2–4.5kHz 挤压比 ${ss.avgHarshDb} dB，` : ''}高音段频谱偏硬偏窄，建议提前收轻音量并用轻微“哭泣”表情打开喉腔。`,
        `${ss.avgHarshDb != null ? `2.2–4.5kHz harshness ${ss.avgHarshDb} dB; ` : ''}tone narrows here — dial volume down 25% with a subtle cry space.`
      )
    );
  }

  // 问题 3：换声区大跳回听提示（保留 v128 的 jump key 便于精准回听换声过渡）
  jumpList.slice(0, 2).forEach(({ a, b, interval }) => {
    add(
      { start: Math.max(a.start, a.end - 0.25), end: Math.min(b.start + 0.25, b.end) },
      'jump',
      t('换声回听', 'Transition'),
      `${noteName(a.mid)} → ${noteName(b.mid)} (${sign(+interval.toFixed(1))} ${t('半音', 'st')})`,
      t('跨音区跳进点：点击回听这里音色是否发虚或突然断层。', 'Register leap cue: replay here to check if tone flips or thins out.')
    );
  });

  // 针对最弱一项匹配用户的 6 条声乐急救口诀
  const minMetric = Math.min(pitchScore, throatScore, breathScore, blendScore);
  if (minMetric === breathScore && breathScore < 85) {
    report.primaryDrill = {
      id: 'breath',
      name: t('2 分钟气息稳托与声带闭合练习', '2-Min Steady Airflow & Clean Closure'),
      targetIssue: t('尾音泄气 / 声带闭合偏松', 'Breath drop / airy tone'),
      steps: [
        t('放松身体，记住「气息吸到哪，就从哪里起音发声」。', 'Relax your shoulders and initiate sound from the exact low spot where your breath lands.'),
        t('用持续的 “vvv” 或 “zzz” 把漏气那句顺一遍，感受气流不断不抖。', 'Sing the weak phrase on a steady "vvv" or "zzz" to lock continuous airflow.'),
        t('声音轻一点，用平稳连贯的气息把长音尾端托完。', 'Sing 20% lighter and let steady air carry the note cleanly to the release.'),
      ],
    };
  } else if (minMetric === throatScore && throatScore < 85) {
    report.primaryDrill = {
      id: 'cry',
      name: t('2 分钟「哭泣表情」松喉开腔急救', '2-Min "Cry Expression" Throat Opener'),
      targetIssue: t('高音喉位偏紧 / 挤压刺耳', 'Throat squeeze / high tension'),
      steps: [
        t('彻底松掉脖子和下巴，进高音前两拍先主动把音量收轻 30%。', 'Drop neck and jaw tension, and dial volume down 30% two beats before the high note.'),
        t('做一个轻微“快哭了”的表情，感受喉咙自然下沉打开。', 'Hold a subtle "about to cry" expression so your larynx drops and throat opens.'),
        t('把声音轻轻挂在鼻梁上，用气带出声音而不是硬顶。', 'Hang placement lightly on the bridge of your nose and let air carry the tone.'),
      ],
    };
  } else if (goal !== null && Math.abs(largest.cents) > 25) {
    report.primaryDrill = {
      id: 'nose',
      name: t('90 秒对照音锁位与鼻梁共鸣', '90-Sec Target Pitch Lock'),
      targetIssue: t('偏离目标对照音', 'Off target pitch'),
      steps: [
        t(`先听一遍 ${ref} 对照音，停一拍，把声音挂在鼻梁上用「嗯」轻声模唱两秒。`, `Listen to ${ref}, pause a beat, then hum lightly on the nose bridge for 2s.`),
        t('声音轻一点再唱「啊」，用气托稳尾音，观察音分指针进入绿区。', 'Sing "ah" lighter with steady airflow and watch the tuner lock green.'),
      ],
    };
  } else {
    report.primaryDrill = {
      id: 'wakeup',
      name: t('90 秒唇颤音与鼻梁位置巩固', '90-Sec Lip Trill & Mask Polish'),
      targetIssue: t('巩固发声松弛度与音准稳态', 'Maintain effortless resonance'),
      steps: [
        t('放松身体和下巴，用轻柔的唇颤音把整句旋律顺滑吹一遍。', 'Relax your jaw and glide through the phrase on an easy lip trill.'),
        t('保持轻微哭泣开喉感与鼻梁挂位，用稳气自然带出歌词。', 'Keep a subtle cry space and nose-bridge placement as you bring lyrics back.'),
      ],
    };
  }

  report.coachSummary =
    overallScore >= 86
      ? t(
          `声学实测表现扎实（综合 ${overallScore} 分，居中率 ${report.within}%，平均偏差 ${report.absCents}¢${avgHnrDb !== null ? `，HNR ${avgHnrDb} dB` : ''}）。可点击下方时间戳回听细节并精修。`,
          `Solid acoustic take (${overallScore}/100, ${report.within}% centered, avg ${report.absCents}¢${avgHnrDb !== null ? `, ${avgHnrDb} dB HNR` : ''}). Replay the marked spots below to polish.`
        )
      : t(
          `离线声学显微镜实测综合 ${overallScore} 分（音准居中率 ${report.within}%，平均误差 ${report.absCents}¢${avgHnrDb !== null ? `，闭合度 HNR ${avgHnrDb} dB` : ''}）。已标出具体时间点，点击即可精准回听。`,
          `Local DSP microscope scored ${overallScore}/100 (${report.within}% centered, avg ${report.absCents}¢ error${avgHnrDb !== null ? `, ${avgHnrDb} dB HNR` : ''}). Tap the timestamps below to replay problem spots.`
        );

  // 供云端 Gemini 真耳朵联合听音参考的客观声学体检单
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
      cents: Math.round(centsFrom(s.mid, goal)),
      driftCents: s.drift,
      levelChangeDb: s.change == null ? null : Number(s.change.toFixed(1)),
      hnrDb: s.avgHnrDb,
      harshDb: s.avgHarshDb,
    })),
  };

  return report;
}

// 3. 统一 40ms 离线等步长精扫（自动挑选最强声道 + 提取 HNR / Harshness 频谱特征）
export function scanRecording(audio, detector) {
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
