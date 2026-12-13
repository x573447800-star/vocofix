// VocoFix — 扩展功能模块（完整中英双语支持）：
// 1. 声乐老师 6 套 2 分钟专项练习（参考站极简 6 卡 + 居中跟练倒计时进度弹窗 + 参考定调音）
// 2. 音域与声部智能匹配
// 3. 精准 Web Audio 节拍器（40–210 BPM + 4 拍强弱视觉指示）
// 4. 本地 IndexedDB 练习历史库（原声永久保存、播放、导出、删除）
import { isZh } from './i18n.js?v=101';

const HISTORY_KEY = 'vc_diagnosis_history_v1';
const AUDIO_DB_NAME = 'vc_history_audio_db';
const AUDIO_STORE = 'clips';
const MEMORY_AUDIO_MAP = new Map();

function openAudioDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(AUDIO_DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(AUDIO_STORE)) {
        req.result.createObjectStore(AUDIO_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function putAudioBlob(id, blob) {
  if (!blob) return false;
  MEMORY_AUDIO_MAP.set(id, blob);
  try {
    const arrayBuffer = await blob.arrayBuffer();
    const record = { arrayBuffer, type: blob.type || 'audio/webm' };
    const db = await openAudioDB();
    await new Promise((res, rej) => {
      const tx = db.transaction(AUDIO_STORE, 'readwrite');
      tx.objectStore(AUDIO_STORE).put(record, id);
      tx.oncomplete = res;
      tx.onerror = () => rej(tx.error);
    });
    db.close();
    return true;
  } catch {
    return true;
  }
}

async function getAudioBlob(id) {
  if (MEMORY_AUDIO_MAP.has(id)) return MEMORY_AUDIO_MAP.get(id);
  try {
    const db = await openAudioDB();
    const rec = await new Promise((res, rej) => {
      const tx = db.transaction(AUDIO_STORE, 'readonly');
      const req = tx.objectStore(AUDIO_STORE).get(id);
      req.onsuccess = () => res(req.result || null);
      req.onerror = () => rej(req.error);
    });
    db.close();
    if (!rec) return null;
    if (rec instanceof Blob) return rec;
    if (rec.arrayBuffer) return new Blob([rec.arrayBuffer], { type: rec.type || 'audio/webm' });
    return null;
  } catch {
    return null;
  }
}

async function deleteAudioBlob(id) {
  MEMORY_AUDIO_MAP.delete(id);
  try {
    const db = await openAudioDB();
    await new Promise((res) => {
      const tx = db.transaction(AUDIO_STORE, 'readwrite');
      tx.objectStore(AUDIO_STORE).delete(id);
      tx.oncomplete = res;
      tx.onerror = res;
    });
    db.close();
  } catch {}
}

async function clearAllAudioBlobs() {
  MEMORY_AUDIO_MAP.clear();
  try {
    const db = await openAudioDB();
    await new Promise((res) => {
      const tx = db.transaction(AUDIO_STORE, 'readwrite');
      tx.objectStore(AUDIO_STORE).clear();
      tx.oncomplete = res;
      tx.onerror = res;
    });
    db.close();
  } catch {}
}

let activeHistoryAudio = null;
let activeHistoryCtx = null;
let activeHistoryBtn = null;

const ICON_PLAY_RED = `<svg class="w-3.5 h-3.5 text-[#FA233B] shrink-0" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>`;
const ICON_STOP_RED = `<svg class="w-3.5 h-3.5 text-[#FA233B] shrink-0" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>`;
const ICON_SAVE_RED = `<svg class="w-3.5 h-3.5 text-[#FA233B] shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`;
const ICON_DEL_RED = `<svg class="w-3.5 h-3.5 text-[#FA233B] shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>`;

function stopHistoryAudio() {
  if (activeHistoryAudio) {
    try { activeHistoryAudio.pause?.(); activeHistoryAudio.stop?.(); } catch {}
    if (activeHistoryAudio._url) URL.revokeObjectURL(activeHistoryAudio._url);
    activeHistoryAudio = null;
  }
  if (activeHistoryCtx) {
    try { activeHistoryCtx.close(); } catch {}
    activeHistoryCtx = null;
  }
  if (activeHistoryBtn) {
    activeHistoryBtn.innerHTML = `${ICON_PLAY_RED}<span>${isZh() ? '播放' : 'Play'}</span>`;
    activeHistoryBtn = null;
  }
}

export async function saveDiagnosisHistory(report, audioBlob = null, clipTitle = '') {
  const id = Date.now();
  let savedAudio = false;
  if (audioBlob) {
    savedAudio = await putAudioBlob(id, audioBlob);
  }
  const list = getDiagnosisHistory();
  list.unshift({
    id,
    title: clipTitle || (isZh() ? '声乐练习录音' : 'Vocal Practice'),
    ts: new Date().toLocaleString(),
    overallScore: report.overallScore,
    vocalRange: report.vocalRange,
    avgCents: report.avgCents,
    topIssue: report.issues?.[0]?.badge || (isZh() ? '声乐诊断' : 'Vocal Check'),
    drillName: report.primaryDrill?.name || '',
    coachSummary: report.coachSummary || '',
    issues: report.issues || [],
    steps: report.primaryDrill?.steps || [],
    scores: report.scores,
    hasAudio: savedAudio,
  });
  localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 30)));
  renderHistoryList();
}

function downloadTextFile(filename, content) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}

function formatHistoryRecord(item, zh) {
  const lines = [
    `VocoFix — ${zh ? '声乐诊断报告' : 'Vocal Diagnostic Report'}`,
    `${zh ? '时间' : 'Date'}: ${item.ts}`,
    `${zh ? '总分' : 'Overall Score'}: ${item.overallScore} / 100`,
    `${zh ? '分项得分' : 'Scores'}: ${zh ? '音准' : 'Pitch'} ${item.scores?.pitchAccuracy ?? '--'} | ${zh ? '喉位放松' : 'Throat'} ${item.scores?.throatRelaxation ?? '--'} | ${zh ? '气息支撑' : 'Breath'} ${item.scores?.breathSupport ?? '--'} | ${zh ? '换声衔接' : 'Blend'} ${item.scores?.registerBlend ?? '--'}`,
  ];
  if (item.coachSummary) lines.push(`${zh ? '教练总评' : 'Summary'}: ${item.coachSummary}`);
  if (item.issues?.length) {
    lines.push(`${zh ? '重点优化项' : 'Key Focus Areas'}:`);
    item.issues.forEach((iss, i) => lines.push(`  ${i + 1}. [${iss.timestamp}] ${iss.title} — ${iss.why}`));
  }
  if (item.drillName) {
    lines.push(`${zh ? '2 分钟急救处方' : '2-Min Drill'}: ${item.drillName}`);
    (item.steps || []).forEach((s, i) => lines.push(`  ${i + 1}. ${s}`));
  }
  return lines.join('\n');
}

export function getDiagnosisHistory() {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
  } catch {
    return [];
  }
}

export function renderHistoryList() {
  const container = document.getElementById('historyList');
  if (!container) return;
  const zh = isZh();
  const list = getDiagnosisHistory();
  if (!list.length) {
    container.innerHTML = `
      <div class="studio-card rounded-2xl p-8 text-center">
        <p class="text-sm text-zinc-400">${zh ? '还没有练习记录。' : 'No vocal checks yet.'}</p>
        <p class="text-xs text-zinc-500 mt-1">${zh ? '完成第一次 30 秒声乐诊断后，你的得分进步轨迹与原声会自动保存在这里。' : 'Run your first 30s diagnosis and your score progression & audio will be saved here.'}</p>
      </div>`;
    return;
  }

  container.innerHTML =
    `<div class="flex justify-end gap-2 mb-3">
      <button id="exportAllHistoryBtn" class="history-dark-btn inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-black hover:bg-zinc-900 text-white border border-white/[0.12] text-xs font-medium transition cursor-pointer">
        ${ICON_SAVE_RED}<span>${zh ? '保存全部' : 'Save All'}</span>
      </button>
      <button id="clearAllHistoryBtn" class="history-dark-btn inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-black hover:bg-zinc-900 text-white border border-white/[0.12] text-xs font-medium transition cursor-pointer">
        ${ICON_DEL_RED}<span>${zh ? '清空历史' : 'Clear All'}</span>
      </button>
    </div>` +
    list
      .map(
        (item, idx) => `
      <div class="history-dark-card rounded-2xl bg-[#0a0a0c] border border-white/[0.09] px-5 py-4 flex flex-wrap items-center justify-between gap-4 transition hover:border-white/[0.18]">
        <div class="flex items-center gap-4 min-w-0">
          <span class="w-6 text-center font-mono text-xs text-zinc-400">#${list.length - idx}</span>
          <div class="w-11 h-11 shrink-0 rounded-xl bg-black border border-white/[0.12] flex flex-col items-center justify-center font-mono leading-none">
            <span class="font-semibold text-base text-white">${item.overallScore}</span>
            <span class="text-[9px] text-[#FF9500] mt-0.5">${zh ? '总分' : 'PTS'}</span>
          </div>
          <div class="min-w-0">
            <div class="flex items-center gap-2.5 flex-wrap">
              <span class="font-semibold text-sm text-white truncate">${item.title || item.topIssue}</span>
              <span class="text-[11px] font-mono text-zinc-400">${item.vocalRange}</span>
            </div>
            <div class="text-xs text-zinc-500 mt-0.5 truncate">${item.ts}</div>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-3">
          <div class="hidden sm:flex items-center gap-3 px-3 py-1.5 rounded-xl bg-black border border-white/[0.08] font-mono text-[11px] text-zinc-400">
            <span>${zh ? '音准' : 'Pitch'} <strong class="text-white font-semibold">${item.scores?.pitchAccuracy ?? '--'}</strong></span>
            <span class="text-white/15">|</span>
            <span>${zh ? '喉位' : 'Throat'} <strong class="text-white font-semibold">${item.scores?.throatRelaxation ?? '--'}</strong></span>
            <span class="text-white/15">|</span>
            <span>${zh ? '气息' : 'Breath'} <strong class="text-white font-semibold">${item.scores?.breathSupport ?? '--'}</strong></span>
          </div>
          <div class="flex items-center gap-1.5">
            <button data-play-id="${item.id}" ${item.hasAudio ? '' : 'disabled title="' + (zh ? '此旧记录未保存音频' : 'No audio saved') + '"'} class="play-history-btn history-dark-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-black hover:bg-zinc-900 border border-white/[0.12] text-white text-xs font-medium transition ${item.hasAudio ? 'cursor-pointer' : 'opacity-40 cursor-not-allowed'}">
              ${ICON_PLAY_RED}<span>${item.hasAudio ? (zh ? '播放' : 'Play') : (zh ? '无音频' : 'None')}</span>
            </button>
            <button data-save-id="${item.id}" class="save-history-btn history-dark-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-black hover:bg-zinc-900 border border-white/[0.12] text-white text-xs font-medium transition cursor-pointer">
              ${ICON_SAVE_RED}<span>${zh ? '保存' : 'Save'}</span>
            </button>
            <button data-del-id="${item.id}" class="del-history-btn history-dark-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-black hover:bg-zinc-900 border border-white/[0.12] text-white text-xs font-medium transition cursor-pointer">
              ${ICON_DEL_RED}<span>${zh ? '删除' : 'Delete'}</span>
            </button>
          </div>
        </div>
      </div>`
      )
      .join('');

  container.querySelectorAll('.play-history-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.getAttribute('data-play-id'));
      if (activeHistoryBtn === btn) {
        stopHistoryAudio();
        return;
      }
      stopHistoryAudio();
      const blob = await getAudioBlob(id);
      if (!blob) {
        btn.innerHTML = `${ICON_PLAY_RED}<span>${zh ? '无音频' : 'No Audio'}</span>`;
        return;
      }
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio._url = url;
      activeHistoryAudio = audio;
      activeHistoryBtn = btn;
      btn.innerHTML = `${ICON_STOP_RED}<span>${zh ? '停止' : 'Stop'}</span>`;
      audio.onended = () => stopHistoryAudio();
      try {
        await audio.play();
      } catch {
        try {
          const ctx = new (window.AudioContext || window.webkitAudioContext)();
          const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
          const src = ctx.createBufferSource();
          src.buffer = decoded;
          src.connect(ctx.destination);
          activeHistoryCtx = ctx;
          activeHistoryAudio = src;
          src.onended = () => stopHistoryAudio();
          src.start(0);
        } catch {
          stopHistoryAudio();
          btn.innerHTML = `${ICON_PLAY_RED}<span>${zh ? '失败' : 'Error'}</span>`;
        }
      }
    });
  });

  container.querySelectorAll('.save-history-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.getAttribute('data-save-id'));
      const item = getDiagnosisHistory().find((x) => x.id === id);
      if (!item) return;
      downloadTextFile(`vocofix-report-${id}.txt`, formatHistoryRecord(item, zh));
      if (item.hasAudio) {
        const blob = await getAudioBlob(id);
        if (blob) {
          const ext = (blob.type || '').includes('mp4') ? 'm4a' : (blob.type || '').includes('mpeg') ? 'mp3' : (blob.type || '').includes('wav') ? 'wav' : 'webm';
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = `vocofix-audio-${id}.${ext}`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 1500);
        }
      }
    });
  });

  document.getElementById('exportAllHistoryBtn')?.addEventListener('click', () => {
    const all = getDiagnosisHistory();
    if (!all.length) return;
    const text = all.map((it) => formatHistoryRecord(it, zh)).join('\n\n========================================\n\n');
    downloadTextFile(`vocofix-all-history-${Date.now()}.txt`, text);
  });

  container.querySelectorAll('.del-history-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      stopHistoryAudio();
      const id = Number(btn.getAttribute('data-del-id'));
      const next = getDiagnosisHistory().filter((x) => x.id !== id);
      localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
      await deleteAudioBlob(id);
      renderHistoryList();
    });
  });

  document.getElementById('clearAllHistoryBtn')?.addEventListener('click', async () => {
    stopHistoryAudio();
    localStorage.setItem(HISTORY_KEY, '[]');
    await clearAllAudioBlobs();
    renderHistoryList();
  });
}

// 声部智能匹配（中英双语）
export function classifyVoiceType(minMidi, maxMidi) {
  const zh = isZh();
  const mid = (minMidi + maxMidi) / 2;
  const octaves = ((maxMidi - minMidi) / 12).toFixed(1);
  if (mid < 52) {
    return {
      type: zh ? '男低音 (Bass)' : 'Bass',
      octaves,
      desc: zh ? '低音区浑厚有磁性 —— 把声音位置轻轻挂在鼻梁上，避免低音闷在喉咙里。' : 'Deep, resonant low end — keep placement forward on the nose bridge.',
    };
  }
  if (mid < 58) {
    return {
      type: zh ? '男中音 (Baritone)' : 'Baritone',
      octaves,
      desc: zh ? '温暖耐听的流行主战声部 —— 上高音时多用“哭泣表情”降喉位，高音立刻轻松打开。' : 'Warm natural pop voice — use the subtle "cry" expression to unlock effortless upper notes.',
    };
  }
  if (mid < 63) {
    return {
      type: zh ? '男高音 / 女低音 (Tenor / Alto)' : 'Tenor / Alto',
      octaves,
      desc: zh ? '明亮富有穿透力 —— 过换声区前记得声音轻一点，用气带过去避免喉位挤卡。' : 'Bright, expressive range — sing lighter through your bridge to avoid throat squeeze.',
    };
  }
  if (mid < 68) {
    return {
      type: zh ? '女中音 (Mezzo-Soprano)' : 'Mezzo-Soprano',
      octaves,
      desc: zh ? '真假声衔接均衡 —— 气息吸到哪里就从哪里发声，能让长音更饱满稳定。' : 'Balanced chest-to-head blend — initiate sound from where your breath lands low.',
    };
  }
  return {
    type: zh ? '女高音 (Soprano)' : 'Soprano',
    octaves,
    desc: zh ? '清亮灵动的高音声部 —— 保持身体放松，用平稳气流托住高音句。' : 'Clear, agile upper register — keep body relaxed and let steady air carry high phrases.',
  };
}

// ======================== 专项练习（参考站同款 6 格极简卡片 + 居中跟练倒计时弹窗） ========================
const WARMUPS = [
  {
    id: 'wakeup',
    duration: 90,
    refFreq: 293.66, // D4
    zh: {
      title: '唇颤音开嗓',
      tag: '开嗓热身',
      cue: '放松脸颊，用均匀气流吹动双唇发出“嘟噜噜”，从说话般舒服的音高轻滑 5 度。',
      steps: [
        '放松脸颊与肩膀，用均匀气流轻轻吹动双唇发出“嘟噜噜”。',
        '在最舒服的 5 个音范围内上下平滑滑音，保持音量轻柔连贯。',
        '若唇颤音突然断掉，说明喉咙紧了，立刻放松用气重新吹起。',
      ],
      rightFeel: '嘴唇轻松震动，喉咙零发力，1 分钟内声音明显变暖灵活。',
    },
    en: {
      title: 'Lip Trill Wake-Up',
      tag: 'Warm-Up',
      cue: 'Relax cheeks and blow steady air through closed lips ("brrr") on an easy 5-note glide.',
      steps: [
        'Drop your shoulders and blow gentle, steady air through relaxed lips ("brrr").',
        'Glide smoothly up and down a comfortable 5-note span at light volume.',
        'If the trill cuts out, reset immediately with looser jaw and steady airflow.',
      ],
      rightFeel: 'Effortless lip buzz and warm, flexible cords with zero throat squeeze.',
    },
  },
  {
    id: 'breath',
    duration: 90,
    refFreq: 261.63, // C4
    zh: {
      title: '低位吸气稳音',
      tag: '气息控制',
      cue: '肩膀不动安静吸气到腰腹，感受气落到哪就从哪起音，句首唱轻留稳气给尾音。',
      steps: [
        '肩膀完全不动，安静地把气吸到腰腹和下肋骨周围。',
        '感受气息落点，发声的一瞬间直接从那个低位支点起音。',
        '开头两字唱轻省气，把均匀气流留给最后的尾音长音。',
      ],
      rightFeel: '唱到句尾下肋骨依然微微撑住，长音稳如直线不发抖。',
    },
    en: {
      title: 'Low Breath Anchor',
      tag: 'Breath Support',
      cue: 'Inhale silently into your lower ribs, initiate sound from that spot, and save air for endings.',
      steps: [
        'Take a quiet, relaxed breath low into your ribs while shoulders stay still.',
        'Start the tone directly from the low spot where the breath landed.',
        'Sing the opening words 20% lighter so steady airflow holds the phrase ending.',
      ],
      rightFeel: 'Lower ribs stay gently expanded with rock-steady sustained endings.',
    },
  },
  {
    id: 'fatigue',
    duration: 120,
    refFreq: 329.63, // E4
    zh: {
      title: '下巴与喉咙卸力',
      tag: '松喉减压',
      cue: '轻打哈欠叹气滑音“呼—”，松开咬肌和舌根，声音收轻 30% 立刻解除挤卡疲劳。',
      steps: [
        '轻揉颧骨下方咬肌，让下巴自然松垂打开。',
        '用“打哈欠后轻叹气”的感觉，从高到低发 5 次轻柔“呼—”滑音。',
        '回到歌曲时把音量降低 30%，改用平稳气流带出声音。',
      ],
      rightFeel: '下巴、舌根和脖子紧绷感瞬间卸掉，喉咙恢复凉爽通透。',
    },
    en: {
      title: 'Jaw & Throat Reset',
      tag: 'Tension Release',
      cue: 'Do gentle yawn-sigh glides on "hoo", unclench your jaw, and sing 30% lighter.',
      steps: [
        'Massage below cheekbones and let your lower jaw hang completely loose.',
        'Glide gently top-to-bottom 5 times on an airy yawn-sigh "hoo".',
        'Return to singing 30% lighter, letting airflow replace neck muscle effort.',
      ],
      rightFeel: 'Instant release in jaw, tongue root, and neck swallowing muscles.',
    },
  },
  {
    id: 'nose',
    duration: 90,
    refFreq: 349.23, // F4
    zh: {
      title: '轻声哼鸣挂鼻梁',
      tag: '音准稳定',
      cue: '轻轻闭唇哼“ng”（像 sing 尾音），感受鼻梁与眉心酥麻微震，再顺势开口唱词。',
      steps: [
        '选一个说话般舒服的音高，轻哼“ng”找到鼻梁眉心微震感。',
        '保持这个靠前的鼻梁共鸣点开口唱歌词，别让声音掉回喉咙。',
        '音量放轻，长音心里微微往上瞄准一点点，音准瞬间锁死中心。',
      ],
      rightFeel: '鼻梁面罩处有清晰明亮微震感，音高集中不闷不偏低。',
    },
    en: {
      title: 'Nose-Bridge Hum',
      tag: 'Pitch Stability',
      cue: 'Hum gently on "ng" to feel a soft buzz on your nose bridge, then open into vowels.',
      steps: [
        'Hum softly on "ng" at a speech-like pitch until your nose bridge buzzes lightly.',
        'Open into lyrics while keeping that bright forward placement.',
        'Stay light on held notes so pitch locks effortlessly dead center.',
      ],
      rightFeel: 'Bright, crisp forward resonance behind your nose with steady pitch.',
    },
  },
  {
    id: 'bridge',
    duration: 120,
    refFreq: 392.0, // G4
    zh: {
      title: '五度轻气滑音',
      tag: '换声衔接',
      cue: '破音点前 2 个音主动收轻音量，用「呜」顺滑滑过五度音程，绝不在拐点猛推。',
      steps: [
        '在平时容易卡顿的位置前 2 个音，提前把声音放轻。',
        '保持轻微哭泣开喉 + 鼻梁挂音，用轻柔「呜」做 1→5→1 滑音。',
        '用一条连贯不断的气流平稳滑过换声点，消除真假声断层。',
      ],
      rightFeel: '真假声过渡像滑梯一样顺滑，没有突然断层或音量暴涨。',
    },
    en: {
      title: '5th Light Airflow Glide',
      tag: 'Register Blend',
      cue: 'Lighten volume 2 notes before your break and glide smoothly on "oo" across a 5th.',
      steps: [
        'Dial volume down 2 notes BEFORE your usual crack point.',
        'Keep subtle cry space + forward nose buzz while gliding 1→5→1 on "oo".',
        'Ride one unbroken stream of air across the bridge without pushing.',
      ],
      rightFeel: 'Smooth, connected glide with zero sudden volume jump or hollow flip.',
    },
  },
  {
    id: 'cry',
    duration: 120,
    refFreq: 440.0, // A4
    zh: {
      title: '哭泣表情开喉',
      tag: '高音轻松',
      cue: '下巴水平不仰头，借一点“快哭了”的表情自然降喉位，收轻 30% 用气带出高音。',
      steps: [
        '松肩、松下巴，保持下巴水平（绝对不仰头伸脖子追高音）。',
        '做一个轻轻“快哭了”的哭泣表情，立刻感受喉位下降、喉腔打开。',
        '用 70% 轻音量配合平稳气流带出高音句，轻松通透不喊叫。',
      ],
      rightFeel: '喉咙后方宽敞凉爽，脖子青筋不暴起，高音明亮有穿透力。',
    },
    en: {
      title: 'Cry Space High Notes',
      tag: 'Easy Highs',
      cue: 'Keep chin level, add a subtle "about to cry" space to lower the larynx, and sing 30% lighter.',
      steps: [
        'Drop shoulders and keep your chin level — never tilt up for high notes.',
        'Make a gentle sob/cry expression and feel your larynx drop open naturally.',
        'Sing high phrases at 70% volume on steady air instead of pushing.',
      ],
      rightFeel: 'Cool, spacious back throat with effortless bright high notes.',
    },
  },
];

function fmtMMSS(sec) {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

let warmupTimer = null;
let warmupRunning = false;
let warmupItem = null;
let warmupRemaining = 0;

async function playGuideTone(freq = 329.63) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state !== 'running') await ctx.resume();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const g = ctx.createGain();
    const g2 = ctx.createGain();
    osc.type = 'sine';
    osc2.type = 'triangle';
    osc.frequency.value = freq;
    osc2.frequency.value = freq * 2;
    g2.gain.value = 0.16;
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.38, now + 0.04);
    g.gain.exponentialRampToValueAtTime(0.001, now + 1.25);
    osc.connect(g);
    osc2.connect(g2).connect(g);
    g.connect(ctx.destination);
    osc.start(now);
    osc2.start(now);
    osc.stop(now + 1.3);
    osc2.stop(now + 1.3);
    setTimeout(() => ctx.close().catch(() => {}), 1500);
  } catch {}
}

function stopWarmupTimer() {
  clearInterval(warmupTimer);
  warmupTimer = null;
  warmupRunning = false;
}

function renderWarmupModalState() {
  if (!warmupItem) return;
  const zh = isZh();
  const w = zh ? warmupItem.zh : warmupItem.en;
  const elapsed = warmupItem.duration - warmupRemaining;
  const pct = Math.min(100, Math.max(0, (elapsed / warmupItem.duration) * 100));

  const titleEl = document.getElementById('warmupModalTitle');
  const tagEl = document.getElementById('warmupModalTag');
  const timeEl = document.getElementById('warmupModalTime');
  const progEl = document.getElementById('warmupModalProgress');
  const cueEl = document.getElementById('warmupModalCue');
  const stepsEl = document.getElementById('warmupModalSteps');
  const goBtn = document.getElementById('warmupModalGoBtn');

  if (titleEl) titleEl.textContent = w.title;
  if (tagEl) tagEl.textContent = w.tag;
  if (timeEl) timeEl.textContent = warmupRemaining <= 0 ? (zh ? '完成 ✓' : 'DONE ✓') : fmtMMSS(warmupRemaining);
  if (progEl) progEl.style.width = `${pct}%`;

  // 随倒计时进度动态高亮当前步骤口诀
  const stepIdx = Math.min(w.steps.length - 1, Math.floor((elapsed / Math.max(1, warmupItem.duration)) * w.steps.length));
  if (cueEl) cueEl.textContent = warmupRunning ? w.steps[stepIdx] : w.cue;
  if (stepsEl) {
    stepsEl.innerHTML =
      w.steps
        .map(
          (s, i) =>
            `<li class="${warmupRunning && i === stepIdx ? 'text-[#61EFCA] font-medium' : 'text-zinc-400'}">${i + 1}. ${s}</li>`
        )
        .join('') +
      `<li class="pt-1.5 text-[11px] text-zinc-500 border-t border-white/[0.06]">${zh ? '正确体感：' : 'Feel: '}${w.rightFeel}</li>`;
  }
  if (goBtn) {
    if (warmupRemaining <= 0) {
      goBtn.textContent = zh ? '再练一遍' : 'Practice Again';
    } else if (warmupRunning) {
      goBtn.textContent = zh ? '暂停跟练' : 'Pause';
    } else if (warmupRemaining < warmupItem.duration) {
      goBtn.textContent = zh ? '继续跟练' : 'Resume';
    } else {
      goBtn.textContent = zh ? '开始跟练' : 'Start Practice';
    }
  }
}

export function openWarmupModalById(id, autoStart = false) {
  const item = WARMUPS.find((x) => x.id === id) || WARMUPS[0];
  if (!item) return;
  stopWarmupTimer();
  warmupItem = item;
  warmupRemaining = item.duration;

  const modal = document.getElementById('warmupGuideModal');
  if (modal) {
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }
  renderWarmupModalState();
  if (autoStart) toggleWarmupModalRun();
}

function toggleWarmupModalRun() {
  if (!warmupItem) return;
  if (warmupRunning) {
    stopWarmupTimer();
    renderWarmupModalState();
    return;
  }
  if (warmupRemaining <= 0) warmupRemaining = warmupItem.duration;
  warmupRunning = true;
  renderWarmupModalState();
  warmupTimer = setInterval(() => {
    warmupRemaining = Math.max(0, warmupRemaining - 1);
    if (warmupRemaining <= 0) {
      stopWarmupTimer();
    }
    renderWarmupModalState();
  }, 1000);
}

let warmupModalBound = false;
function bindWarmupModalOnce() {
  if (warmupModalBound) return;
  warmupModalBound = true;
  const closeModal = () => {
    stopWarmupTimer();
    const modal = document.getElementById('warmupGuideModal');
    modal?.classList.add('hidden');
    modal?.classList.remove('flex');
  };
  document.getElementById('closeWarmupModalBtn')?.addEventListener('click', closeModal);
  document.getElementById('warmupGuideModal')?.addEventListener('click', (e) => {
    if (e.target?.id === 'warmupGuideModal') closeModal();
  });
  document.getElementById('warmupModalRefBtn')?.addEventListener('click', () => {
    playGuideTone(warmupItem?.refFreq || 329.63);
  });
  document.getElementById('warmupModalGoBtn')?.addEventListener('click', toggleWarmupModalRun);
}

export function initWarmupsUI() {
  bindWarmupModalOnce();
  const grid = document.getElementById('warmupsGrid');
  if (!grid) return;
  const zh = isZh();

  // 参考站同款极简 2 列圆角模块卡片：标题 + 分类标签 + 右侧薄荷绿时长（点击弹出居中跟练倒计时进度弹窗）
  grid.innerHTML = WARMUPS.map((item) => {
    const w = zh ? item.zh : item.en;
    return `
      <button type="button" data-warmup-id="${item.id}" class="warmup-start-btn studio-card w-full text-left rounded-2xl px-5 py-4.5 hover:border-[#61EFCA]/45 hover:bg-white/[0.03] transition flex items-center justify-between gap-4 cursor-pointer group">
        <div class="min-w-0 space-y-1">
          <div class="font-semibold text-[15px] text-white group-hover:text-[#61EFCA] transition truncate">${w.title}</div>
          <div class="text-xs text-zinc-400 truncate">${w.tag}</div>
        </div>
        <div class="flex items-center gap-2.5 shrink-0">
          <span class="font-mono text-sm font-semibold text-[#61EFCA]">${fmtMMSS(item.duration)}</span>
          <span class="w-7 h-7 rounded-full bg-white/[0.05] group-hover:bg-[#61EFCA]/15 text-zinc-400 group-hover:text-[#61EFCA] flex items-center justify-center transition">
            <svg class="w-3.5 h-3.5 ml-0.5" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
          </span>
        </div>
      </button>`;
  }).join('');

  grid.querySelectorAll('.warmup-start-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      openWarmupModalById(btn.getAttribute('data-warmup-id'), false);
    });
  });

  if (warmupItem && !document.getElementById('warmupGuideModal')?.classList.contains('hidden')) {
    renderWarmupModalState();
  }
}

// ======================== 精准 Web Audio 节拍器（参考站同款 40–210 BPM + 4 拍强弱指示） ========================
export function initMetronome() {
  const toggleBtn = document.getElementById('metroToggleBtn');
  const bpmRange = document.getElementById('metroBpmRange');
  const bpmLabel = document.getElementById('metroBpmLabel');
  const dots = Array.from(document.querySelectorAll('.metro-beat-dot'));
  if (!toggleBtn || !bpmRange || !bpmLabel) return;

  let running = false;
  let timer = null;
  let metroCtx = null;
  let beat = 0;

  const paintDots = (activeIdx) => {
    dots.forEach((d, idx) => {
      const on = idx === activeIdx;
      d.classList.toggle('bg-[#61EFCA]', on);
      d.classList.toggle('scale-125', on);
      d.classList.toggle('bg-white/15', !on);
    });
  };

  const playClick = async () => {
    if (!metroCtx) metroCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (metroCtx.state !== 'running') {
      try { await metroCtx.resume(); } catch {}
    }
    const osc = metroCtx.createOscillator();
    const gain = metroCtx.createGain();
    const idx = beat % 4;
    osc.frequency.value = idx === 0 ? 1120 : 780;
    gain.gain.setValueAtTime(idx === 0 ? 0.36 : 0.24, metroCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, metroCtx.currentTime + 0.05);
    osc.connect(gain);
    gain.connect(metroCtx.destination);
    osc.start();
    osc.stop(metroCtx.currentTime + 0.05);
    paintDots(idx);
    beat++;
  };

  const restartInterval = () => {
    clearInterval(timer);
    const ms = Math.round(60000 / Math.max(40, Math.min(210, Number(bpmRange.value || 90))));
    playClick();
    timer = setInterval(playClick, ms);
  };

  const stopMetro = () => {
    if (!running) return;
    running = false;
    clearInterval(timer);
    paintDots(-1);
    const zh = isZh();
    toggleBtn.textContent = zh ? '启动节拍器' : 'Start Metronome';
    toggleBtn.classList.remove('bg-rose-500', 'text-white');
    toggleBtn.classList.add('mint-cta');
  };

  bpmRange.addEventListener('input', () => {
    bpmLabel.textContent = `${bpmRange.value} BPM`;
    if (running) restartInterval();
  });

  toggleBtn.addEventListener('click', () => {
    const zh = isZh();
    if (running) {
      stopMetro();
    } else {
      running = true;
      beat = 0;
      restartInterval();
      toggleBtn.textContent = zh ? '停止' : 'Stop';
      toggleBtn.classList.remove('mint-cta');
      toggleBtn.classList.add('bg-rose-500', 'text-white');
    }
  });

  return { stop: stopMetro };
}
