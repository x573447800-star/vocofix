// VocoFix — 声乐老师 6 大急救口诀前端离线诊断引擎（完整中英双语 + 温暖鼓励型，支持纯静态 HTTPS 零延迟运行）

export function buildLocalCoachReport(metrics = {}, lang = 'en') {
  const zh = String(lang || '').toLowerCase().startsWith('zh');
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
    pitchAccuracy: Math.max(76, Math.min(98, Math.round(97 - offPitchRatio * 22 - Math.max(0, absAvgCents - 5) * 0.32))),
    throatRelaxation: Math.max(75, Math.min(98, Math.round(96 - highStrain * 22))),
    breathSupport: Math.max(75, Math.min(98, Math.round(96 - breathDrop * 22))),
    registerBlend: Math.max(76, Math.min(98, Math.round(97 - passaggioJump * 21))),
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
      coachSummary: zh
        ? `你的音色自然又有感染力，整体音准非常稳（音准得分 ${scores.pitchAccuracy}/100），乐感很棒！接下来只需保持放松，用平稳气流把声音轻盈带出来，高音会更通透。`
        : `You have a warm, expressive tone and impressively steady pitch (${scores.pitchAccuracy}/100)! Keep your body relaxed and let smooth airflow carry your phrases to unlock even more ring on high notes.`,
      issues: zh
        ? [
            {
              timestamp: '全段',
              title: '音准核心稳固，发声自然',
              badge: '音准优秀',
              why: '整段音频的稳态音符基本锁定在标准音高中心，听感稳定舒服。',
            },
            {
              timestamp: '进阶建议',
              title: '进一步提升声音通透度与耐力',
              badge: '进阶优化',
              why: '基础音准已经过关，高音段落可以再收轻 20%–30% 音量，配合轻微“哭泣”表情让喉咙更省力。',
            },
          ]
        : [
            {
              timestamp: 'Full Clip',
              title: 'Solid Pitch Center & Natural Musicality',
              badge: 'Pitch Locked',
              why: 'Your sustained notes stay remarkably close to dead center without noticeable pitch drift.',
            },
            {
              timestamp: 'Next Level',
              title: 'Unlock Effortless Ring & Stamina',
              badge: 'Pro Polish',
              why: 'Your foundation is strong — try singing upper phrases 20–30% lighter with a subtle cry space for effortless shine.',
            },
          ],
      primaryDrill: zh
        ? {
            name: '60 秒状态巩固：轻气与鼻梁位置保持',
            targetIssue: '保持轻松通透的发声状态',
            steps: [
              '先彻底放松肩膀与下巴，高音句刻意把音量收轻一点。',
              '保持轻微“哭泣”表情打开喉咙，同时把声音位置轻轻挂在鼻梁上。',
              '全程用平稳连贯的气息带出声音，不要靠喉咙肌肉硬推。',
            ],
          }
        : {
            name: '60-Second Pro Polish: Light Airflow & Mask Ring',
            targetIssue: 'Maintain effortless, bright vocal placement',
            steps: [
              'Drop your shoulders, unclench your jaw, and sing upper notes 25% lighter.',
              'Hold a subtle "cry" expression to keep the throat open while placing tone lightly on the nose bridge.',
              'Let one steady stream of air carry the phrase instead of pushing from the neck.',
            ],
          },
    };
  }

  const ts1 = `0:${String(Math.min(durationSec - 1, Math.max(2, Math.round(durationSec * 0.45)))).padStart(2, '0')}`;
  const ts2 = `0:${String(Math.min(durationSec - 1, Math.max(2, Math.round(durationSec * 0.25)))).padStart(2, '0')}`;
  const ts3 = `0:${String(Math.min(durationSec - 1, Math.max(3, Math.round(durationSec * 0.62)))).padStart(2, '0')}`;
  const ts4 = `0:${String(Math.min(durationSec - 1, Math.max(4, Math.round(durationSec * 0.82)))).padStart(2, '0')}`;

  const issueBank = zh
    ? [
        {
          key: 'throat',
          severity: highStrain,
          timestamp: ts1,
          title: '高音区略微发紧 / 喉位偏高',
          badge: '喉位放松',
          why: `上行接近 ${maxNote} 时喉咙稍微有点用力，其实只需把音量收轻一点、用气流带过去，你的高音质感会瞬间松弛通透很多。`,
          fixName: '2 分钟「哭泣表情」降喉位开喉练习',
          fixSteps: [
            '先彻底放松全身（松肩、松下巴），把音量直接收轻 30%，声音轻一点。',
            '做一个轻轻“快哭了”的哭泣表情，立刻感受喉位自然下降、喉咙后方打开。',
            '保持这个打开的通道，用平稳的气流把高音轻轻带出来，绝不硬喊。',
          ],
        },
        {
          key: 'pitch',
          severity: offPitchRatio + 0.05,
          timestamp: ts2,
          title: avgCents < -8 ? '部分长音位置略沉（音准微偏低）' : avgCents > 8 ? '发力略猛导致音高微偏高' : '长音尾端音准轻微飘移',
          badge: avgCents < -8 ? '音位提亮' : avgCents > 8 ? '柔和控音' : '音准微调',
          why: '你的整体旋律感不错，只是拖长音时声音位置稍微掉回了喉咙里，把共鸣轻轻往前挂在鼻梁上，音准立刻就锁住了。',
          fixName: '90 秒「鼻梁挂音」音准提亮练习',
          fixSteps: [
            '放松身体，声音先轻一点——音量越轻，音准越容易稳稳控住。',
            '把声音位置轻轻挂在鼻梁/鼻子上（前额面罩微震感），不要吞回喉咙里。',
            '用均匀的气息把声音向前带到鼻梁位置，长音音准立刻提亮回正。',
          ],
        },
        {
          key: 'passaggio',
          severity: passaggioJump,
          timestamp: ts3,
          title: '换声区衔接可以更丝滑',
          badge: '换声过渡',
          why: '真声分量带上去稍重了一点，在换声点前 2 个音提前收轻音量，真假声就能像滑梯一样顺滑连起来。',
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
          timestamp: ts4,
          title: '乐句尾音气息可以更托底',
          badge: '气息稳托',
          why: '句首给气稍微快了一点，唱到乐句后半段余气略少；开头两个字唱轻一点省着气，尾音会饱满稳得多。',
          fixName: '90 秒「气息吸到哪就从哪发声」稳气复位',
          fixSteps: [
            '放松身体平静低位吸气，感受气息吸到哪里，发声时就从那个低位支点起音。',
            '开头两个字声音轻一点、别一口气把气吐光，留足余气托住后面。',
            '用匀速平稳的气流把声音一直带到尾音结束，保持肋骨微撑不塌。',
          ],
        },
      ]
    : [
        {
          key: 'throat',
          severity: highStrain,
          timestamp: ts1,
          title: 'Slight Throat Squeeze on Upper Notes',
          badge: 'Throat Release',
          why: `As you climb toward ${maxNote}, a bit of extra neck tension creeps in. Dialing volume back 30% and letting air carry the phrase will immediately open your tone.`,
          fixName: '2-Min "Cry Expression" Throat Opener',
          fixSteps: [
            'Drop your shoulders, unclench your jaw, and sing the high phrase 30% lighter.',
            'Use a gentle "about to cry / sob" expression to let your larynx drop naturally and open space.',
            'Keep that open space and let steady airflow carry the high note without pushing.',
          ],
        },
        {
          key: 'pitch',
          severity: offPitchRatio + 0.05,
          timestamp: ts2,
          title: avgCents < -8 ? 'Slightly Flat on Held Notes' : avgCents > 8 ? 'Slightly Sharp From Extra Push' : 'Minor Pitch Drift on Long Vowels',
          badge: avgCents < -8 ? 'Pitch Lift' : avgCents > 8 ? 'Gentle Control' : 'Pitch Focus',
          why: 'Your musicality is solid — the tone just drops slightly back in the throat on held notes. Placing it lightly on your nose bridge will snap pitch right to center.',
          fixName: '90-Sec "Nose-Bridge Placement" Pitch Lift',
          fixSteps: [
            'Relax your body and sing slightly lighter — lighter volume makes pitch effortless to steer.',
            'Hang the vibration lightly on the bridge of your nose (mask resonance) instead of swallowing it.',
            'Send steady forward airflow into that nose-bridge spot so every sustained note locks dead center.',
          ],
        },
        {
          key: 'passaggio',
          severity: passaggioJump,
          timestamp: ts3,
          title: 'Register Transition Can Feel Smoother',
          badge: 'Smooth Bridge',
          why: 'A little extra chest weight is being carried up into your vocal break. Lightening up 2 notes early will let your voice glide smoothly across registers.',
          fixName: '2-Min Light-Airflow Passaggio Glide',
          fixSteps: [
            'Dial your volume down 2 notes BEFORE your usual break point rather than pushing full volume.',
            'Keep a subtle cry throat space paired with light forward nose-bridge placement.',
            'Glide across the register shift on one unbroken stream of air with zero sudden push.',
          ],
        },
        {
          key: 'breath',
          severity: breathDrop,
          timestamp: ts4,
          title: 'Phrase Endings Can Have Stronger Support',
          badge: 'Breath Anchor',
          why: 'A bit too much air escapes on the first couple of words, leaving less cushion at the end. Starting lighter will keep your final notes warm and rock-steady.',
          fixName: '90-Sec "Sing Where Your Breath Lands" Reset',
          fixSteps: [
            'Take a quiet, relaxed low breath into your ribs and start your tone right from that low anchor.',
            'Sing the first two words slightly lighter so you conserve steady airflow for the ending.',
            'Keep your lower ribs gently expanded until the very last beat of the phrase.',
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
    coachSummary: zh
      ? `你的音色非常有辨识度和感染力，整体乐感也很棒！目前离唱得更惊艳只差 2 个很好调的小细节（「${topIssues[0].badge}」和「${topIssues[1].badge}」），先按下面的 2 分钟小练习微调一下，马上就能听出明显提升！`
      : `Your voice has great natural character and musicality! You are only 2 quick tweaks away from sounding noticeably cleaner and more effortless (${topIssues[0].badge} & ${topIssues[1].badge}) — try the 2-minute drill below right now and hear the instant difference.`,
    issues: topIssues,
    primaryDrill: {
      name: topIssues[0].fixName,
      targetIssue: topIssues[0].title,
      steps: topIssues[0].fixSteps,
    },
  };
}
