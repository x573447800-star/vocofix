// 声乐老师 6 大急救口诀前端离线诊断引擎（简体中文版，支持纯静态 HTTPS 运行）

export function buildLocalCoachReport(metrics = {}) {
  const flatRatio = Number(metrics.flatRatio ?? 0);
  const offPitchRatio = Number(metrics.offPitchRatio ?? flatRatio);
  const highStrain = Number(metrics.highStrain ?? 0.15);
  const breathDrop = Number(metrics.breathDrop ?? 0.15);
  const passaggioJump = Number(metrics.passaggioJump ?? 0.1);
  const durationSec = Math.max(3, Math.round(Number(metrics.durationSec ?? 12)));
  const minNote = metrics.minNote || 'A3';
  const maxNote = metrics.maxNote || 'G4';
  const avgCents = Number(metrics.avgCents ?? 0);
  const absAvgCents = Number(metrics.absAvgCents ?? Math.abs(avgCents));

  const scores = {
    pitchAccuracy: Math.max(74, Math.min(99, Math.round(98 - offPitchRatio * 24 - Math.max(0, absAvgCents - 5) * 0.35))),
    throatRelaxation: Math.max(72, Math.min(98, Math.round(97 - highStrain * 25))),
    breathSupport: Math.max(73, Math.min(98, Math.round(97 - breathDrop * 24))),
    registerBlend: Math.max(74, Math.min(98, Math.round(97 - passaggioJump * 23))),
  };

  const overallScore = Math.round(
    (scores.pitchAccuracy + scores.throatRelaxation + scores.breathSupport + scores.registerBlend) / 4
  );

  if (scores.pitchAccuracy >= 92 && absAvgCents <= 10) {
    return {
      mode: 'acoustic-teacher-engine',
      overallScore,
      vocalRange: `${minNote} – ${maxNote}`,
      avgCents,
      scores,
      coachSummary: `整体音准非常稳定（音准得分 ${scores.pitchAccuracy}/100），没有明显跑调问题。接下来只需保持身体放松、用稳气自然带出声音即可。`,
      issues: [
        {
          timestamp: '全段',
          title: '音准核心稳固，发声自然',
          badge: '音准优秀',
          why: '整段音频的稳态音符基本锁定在标准音高中心，没有明显偏低或漂移。',
        },
        {
          timestamp: '进阶建议',
          title: '提升声音通透度与耐力',
          badge: '进阶优化',
          why: '基础音准已经过关，高音段落可以再轻唱 20%–30%，配合轻微哭泣表情保持喉咙打开。',
        },
      ],
      primaryDrill: {
        name: '60 秒状态保持：轻气与鼻梁位置巩固',
        targetIssue: '保持轻松通透的发声状态',
        steps: [
          '先彻底放松肩膀与下巴，高音句刻意把音量收轻一点。',
          '保持轻微“哭泣”表情打开喉咙，同时把声音位置轻轻挂在鼻梁上。',
          '全程用平稳连贯的气息带出声音，不要靠喉咙肌肉硬推。',
        ],
      },
    };
  }

  const issueBank = [
    {
      key: 'throat',
      severity: highStrain,
      timestamp: `0:${String(Math.min(durationSec - 1, Math.max(2, Math.round(durationSec * 0.45)))).padStart(2, '0')}`,
      title: '高音挤卡 / 喉位上提',
      badge: '喉位紧张',
      why: `上行到高音区（接近 ${maxNote}）时喉位抬高、喉咙发紧，声音偏挤，是在靠脖子力量硬撑而不是用气带出来。`,
      fixName: '2 分钟「哭泣表情」降喉位开喉急救',
      fixSteps: [
        '先彻底放松全身（松肩、松下巴），把音量直接收轻 30%，声音轻一点。',
        '做一个轻轻“快哭了”的哭泣表情，立刻感受喉位自然下降、喉咙后方打开。',
        '保持这个打开的通道，用平稳的气流把高音轻轻带出来，绝不硬喊。',
      ],
    },
    {
      key: 'pitch',
      severity: offPitchRatio + 0.05,
      timestamp: `0:${String(Math.min(durationSec - 1, Math.max(2, Math.round(durationSec * 0.25)))).padStart(2, '0')}`,
      title: avgCents < -8 ? '音准持续偏低（音位下沉）' : avgCents > 8 ? '音准偏高（发力过猛）' : '长音音准轻微飘移',
      badge: avgCents < -8 ? '音准偏低' : avgCents > 8 ? '音准偏高' : '音准不稳',
      why: '声音位置掉在喉咙里偏沉偏重，导致拖长音时音高中心慢慢往下掉。',
      fixName: '90 秒「鼻梁挂音」音准提亮急救',
      fixSteps: [
        '放松身体，声音先轻一点——音量越轻，音准越容易稳稳控住。',
        '把声音位置轻轻挂在鼻梁/鼻子上（前额面罩微震感），不要吞回喉咙里。',
        '用均匀的气息把声音向前带到鼻梁位置，长音音准立刻提亮回正。',
      ],
    },
    {
      key: 'passaggio',
      severity: passaggioJump,
      timestamp: `0:${String(Math.min(durationSec - 1, Math.max(3, Math.round(durationSec * 0.62)))).padStart(2, '0')}`,
      title: '换声区断层 / 容易破音',
      badge: '换声断层',
      why: '真声分量带得太重太高，冲到换声点时声带拉不住，导致声音突然断层或发虚翻掉。',
      fixName: '2 分钟「轻气过换声区」顺滑过渡',
      fixSteps: [
        '在快到换声点前 2 个音就开始把声音放轻一点，别顶着大音量往上冲。',
        '保持轻微哭泣表情让喉咙打开，同时把声音轻挂在鼻子上。',
        '用连续不断的气流把声音平稳带过换声区，不要在拐点突然加大推力。',
      ],
    },
    {
      key: 'breath',
      severity: breathDrop,
      timestamp: `0:${String(Math.min(durationSec - 1, Math.max(4, Math.round(durationSec * 0.82)))).padStart(2, '0')}`,
      title: '气息支撑不足 / 尾音发虚发抖',
      badge: '尾音发虚',
      why: '吸气偏浅且句首漏气太快，唱到乐句后半段没气托底，尾音发虚、音量塌陷。',
      fixName: '90 秒「气息吸到哪就从哪发声」稳气复位',
      fixSteps: [
        '放松身体平静低位吸气，感受气息吸到哪里，发声时就从那个低位支点起音。',
        '开头两个字声音轻一点、别一口气把气吐光，留足余气托住后面。',
        '用匀速平稳的气流把声音一直带到尾音结束，保持肋骨微撑不塌。',
      ],
    },
  ];

  issueBank.sort((a, b) => b.severity - a.severity);
  const topIssues = issueBank.slice(0, 2);

  return {
    mode: 'acoustic-teacher-engine',
    overallScore,
    vocalRange: `${minNote} – ${maxNote}`,
    avgCents,
    scores,
    coachSummary: `你的音色非常有辨识度和感染力，整体乐感也很棒！目前离唱得更惊艳只差 2 个很好调的小细节（「${topIssues[0].badge}」和「${topIssues[1].badge}」），先按下面的 2 分钟小练习微调一下，马上就能听出明显提升！`,
    issues: topIssues,
    primaryDrill: {
      name: topIssues[0].fixName,
      targetIssue: topIssues[0].title,
      steps: topIssues[0].fixSteps,
    },
  };
}
