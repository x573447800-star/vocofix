// VocalCheck Suno-Style 扩展功能模块（完整中英双语支持）：
// 1. 音域测试与声部匹配 (Vocal Range Test)
// 2. 声乐老师 6 套 2 分钟速效修复 (2-Min Guided Warmups)
// 3. 精准 Web Audio 节拍器 (Metronome 60-140 BPM)
// 4. 本地诊断历史库 (Local History)
import { isZh } from './i18n.js?v=98';

const HISTORY_KEY = 'vc_diagnosis_history_v1';
const AUDIO_DB_NAME = 'vc_history_audio_db';
const AUDIO_STORE = 'clips';
const MEMORY_AUDIO_MAP = new Map(); // 当前会话内存兜底，确保录完/上传后秒播不丢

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
    return true; // 即使 IndexedDB 受限，当前会话内存依然可播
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
    version: report.version,within: report.within,reference: report.reference,
    absCents:report.absCents,held:report.held,longWidth:report.longWidth,levelChange:report.levelChange,
    vocalRange: report.vocalRange,
    avgCents: report.avgCents,
    topIssue: report.issues?.[0]?.badge || (isZh() ? '声乐诊断' : 'Vocal Check'),
    drillName: report.primaryDrill?.name || '',
    coachSummary: report.coachSummary || '',
    issues: report.issues || [],
    steps: report.primaryDrill?.steps || [],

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
    item.vocalRange,
  ];
  if(item.version===2){
    lines.push(`${item.reference} ±25¢ · ${item.within}%`,
      `${zh?'平均偏差':'Mean offset'} ${item.avgCents}¢ · ${zh?'平均绝对偏差':'Mean absolute offset'} ${item.absCents}¢`);
    if(item.held!=null) lines.push(`${zh?'最长音段':'Longest note'} ${item.held}s · ${zh?'波动':'Spread'} ${item.longWidth}¢ · ${zh?'音量变化':'Level change'} ${item.levelChange??'—'} dB`);
  }else{
    lines.push(zh?'旧版历史评分，仅供存档。':'Legacy report for archival reference.',String(item.overallScore??'—'));
  }
  if (item.coachSummary) lines.push(`${zh ? '教练总评' : 'Summary'}: ${item.coachSummary}`);
  if (item.issues?.length) {
    lines.push(`${zh ? '重点优化项' : 'Key Focus Areas'}:`);
    item.issues.forEach((iss, i) => lines.push(`  ${i + 1}. [${iss.timestamp}] ${iss.title} — ${iss.why}`));
  }
  if (item.drillName) {
    lines.push(`${zh ? '建议练习' : 'Exercise'}: ${item.drillName}`);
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
      <div class="rounded-2xl bg-white/[0.02] border border-white/[0.06] p-8 text-center">
        <p class="text-sm text-zinc-400">${zh ? '还没有练习记录。' : 'No vocal checks yet.'}</p>
        <p class="text-xs text-zinc-500 mt-1">${zh ? '完成第一次 30 秒声乐诊断后，你的得分进步轨迹会自动保存在这里。' : 'Run your first 30s diagnosis and your score progression will be tracked here.'}</p>
      </div>`;
    return;
  }

  container.innerHTML =
    `<div class="flex justify-end gap-2 mb-3">
      <button id="exportAllHistoryBtn" class="history-dark-btn inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-black hover:bg-zinc-900 text-white border border-white/[0.12] text-xs font-medium transition">
        ${ICON_SAVE_RED}<span>${zh ? '保存全部' : 'Save All'}</span>
      </button>
      <button id="clearAllHistoryBtn" class="history-dark-btn inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-black hover:bg-zinc-900 text-white border border-white/[0.12] text-xs font-medium transition">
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
            <span class="font-semibold text-base text-white">${item.version===2?item.within+'%':item.overallScore}</span>
            <span class="text-[9px] text-[#FF9500] mt-0.5">${item.version===2?'±25¢':(zh?'旧版':'OLD')}</span>
          </div>
          <div class="min-w-0">
            <div class="flex items-center gap-2.5 flex-wrap">
              <span class="font-semibold text-sm text-white truncate">${String(item.title || item.topIssue).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')}</span>
              <span class="text-[11px] font-mono text-zinc-400">${item.vocalRange}</span>
            </div>
            <div class="text-xs text-zinc-500 mt-0.5 truncate">${item.ts}</div>
          </div>
        </div>

        <!-- 极简黑白红右侧栏：黑底、白字、红图标 -->
        <div class="flex flex-wrap items-center gap-3">
          <div class="hidden sm:flex items-center gap-3 px-3 py-1.5 rounded-xl bg-black border border-white/[0.08] font-mono text-[11px] text-zinc-400">
            ${item.version===2?`<span>${item.reference} · ${zh?'平均绝对偏差':'Mean absolute offset'} <strong class="text-white">${item.absCents}¢</strong></span>`:
              (zh?'旧版评分，未重新分析':'Legacy report, not reanalyzed')}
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
        // 兜底：若 <audio> 解码失败，自动改用 Web Audio API 解码播放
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
      desc: zh ? '低音区浑厚有磁性 —— 建议把声音位置轻轻挂在鼻梁上，避免低音闷在喉咙里。' : 'Deep, resonant low end — focus on keeping placement forward on the nose bridge.',
    };
  }
  if (mid < 58) {
    return {
      type: zh ? '男中音 (Baritone)' : 'Baritone',
      octaves,
      desc: zh ? '温暖耐听的流行主战声部 —— 上高音时多用“哭泣表情”降喉位，高音立刻轻松打开。' : 'Warm natural pop/rock voice — use the "cry" expression to unlock effortless upper notes.',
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
    desc: zh ? '清亮灵动的高音声部 —— 保持身体放松，用平稳气流托住高音句。' : 'Clear, agile upper register — keep the body relaxed and let steady air carry high phrases.',
  };
}

// 6 套声乐老师 2 分钟速效修复（按「开嗓 → 气息 → 放松 → 共鸣音准 → 换声 → 高音」科学声乐顺序排列，中英双语）
const WARMUPS = [
  {
    id: 'wakeup',
    duration: 90,
    zh: {
      tag: '开嗓唤醒',
      title: '90 秒唇颤音（打嘟）安全开嗓',
      cue: '嘴唇放松吹“嘟噜噜” + 均匀气流 → 轻滑 5 度音阶 → 零伤嗓唤醒声带。',
      steps: [
        '放松脸颊，用均匀气流吹动双唇发出“嘟噜噜”声，从最舒服的中音开始。',
        '在轻松的 5 个音范围内上下平滑滑音，持续 60 秒。',
        '如果唇颤音突然断掉，说明喉咙又紧了，立刻放松用气重新吹起来。',
      ],
      rightFeel: '嘴唇轻松震动，1 分钟内声音明显变暖、变灵活。',
      avoid: '没开嗓就直接硬飙高音，容易声带充血疲劳。',
    },
    en: {
      tag: 'Cold Voice',
      title: '90-Second Lip Trill Wake-Up',
      cue: 'Loose lips "brrr" + steady air → Gentle 5-note glides → Zero throat strain.',
      steps: [
        'Relax your face and blow steady air through closed lips ("brrr") on an easy middle note.',
        'Glide smoothly up and down a comfortable 5-note range for 60 seconds.',
        'Stop immediately if the trill cuts out — that means your throat squeezed instead of air flowing.',
      ],
      rightFeel: 'Effortless lip buzz and warm, flexible vocal cords within 1 minute.',
      avoid: 'Forcing high notes before your voice feels loose and responsive.',
    },
  },
  {
    id: 'breath',
    duration: 90,
    zh: {
      tag: '气息尾音',
      title: '「气息吸到哪就从哪发声」稳气复位',
      cue: '全身放松低位吸气 → 气息落到哪就从哪起音 → 声音轻一点省着气唱完尾音。',
      steps: [
        '肩膀完全不动，安静地把气吸到腰腹和下肋骨处。',
        '感受气息落到哪里，发声的一瞬间就从那个低位支点直接起音。',
        '乐句开头两个字唱轻一点不乱漏气，把稳气留给最后的尾音长音。',
      ],
      rightFeel: '唱到句尾时下肋骨依然微微撑住，尾音稳如直线不发抖。',
      avoid: '吸气时耸肩抬胸，或者第一句就把一半的气全吐光。',
    },
    en: {
      tag: 'Breath Support',
      title: 'Sing Where Your Breath Lands',
      cue: 'Relax whole body → Feel where breath lands low → Initiate sound from that exact spot.',
      steps: [
        'Take a silent, relaxed breath low into your ribs and belly while shoulders stay still.',
        'Wherever you feel the air land low in your torso, start your tone right from that anchor.',
        'Sing slightly lighter on the first two words so you save steady air for the final held note.',
      ],
      rightFeel: 'Lower ribs stay gently expanded and the phrase ending holds rock-steady.',
      avoid: 'Lifting your shoulders on inhale or dumping half your air on the very first word.',
    },
  },
  {
    id: 'fatigue',
    duration: 120,
    zh: {
      tag: '嗓子发紧',
      title: '2 分钟下巴与喉咙卸力复位',
      cue: '轻打哈欠叹气滑音 → 放松舌根下巴 → 声音收轻 30% 立刻解累。',
      steps: [
        '轻揉颧骨下方咬肌，让下巴自然松垂打开。',
        '用“打哈欠后轻叹气”的感觉，从高到低发 5 次轻柔的“呼—”滑音。',
        '回到歌曲时把音量降低 30%，改用气流带声音，彻底卸掉脖子代偿发力。',
      ],
      rightFeel: '下巴、舌根和吞咽肌的紧绷感瞬间卸掉，喉咙恢复轻松。',
      avoid: '用力清嗓子咳嗽，或在嗓子干哑时继续硬唱。',
    },
    en: {
      tag: 'Vocal Tension',
      title: '2-Minute Jaw & Throat Reset',
      cue: 'Yawn-sigh exhale → Loose tongue & jaw → Light airy hum to reset overworked muscles.',
      steps: [
        'Gently massage below your cheekbones and let your lower jaw hang completely loose.',
        'Do 5 quiet "yawn-sigh" glides from a light upper note down to a relaxed low note on "hoo".',
        'Return to singing 30% lighter and let airflow do the work instead of throat muscles.',
      ],
      rightFeel: 'Immediate release of tightness in the jaw, tongue root, and swallowing muscles.',
      avoid: 'Clearing your throat harshly or singing through scratchy fatigue.',
    },
  },
  {
    id: 'nose',
    duration: 90,
    zh: {
      tag: '音准偏低',
      title: '「鼻梁挂音」音准提亮急救',
      cue: '声音位置轻轻挂在鼻梁上 → 声音轻一点 → 音准瞬间回正。',
      steps: [
        '轻轻哼鸣“ng”（像“sing”的尾音），感受鼻梁与眉心处微微酥麻震动。',
        '保持这个鼻梁位置开口唱真歌词，别让声音掉回喉咙深处。',
        '音量放轻，每个长音心里稍微往上瞄一点点，音准立刻锁死中心。',
      ],
      rightFeel: '鼻梁与面罩处有清晰明亮的微震感，声音不闷不沉。',
      avoid: '把元音吞回喉咙里，或者压着嗓子唱得过重过暗。',
    },
    en: {
      tag: 'Flat Pitch Fix',
      title: 'Nose-Bridge Placement Lift',
      cue: 'Hang sound lightly on the bridge of your nose → Sing lighter → Lock pitch dead center.',
      steps: [
        'Hum on a light "ng" (end of "sing") until you feel a soft buzz right on the bridge of your nose.',
        'Open into the real lyrics without letting that buzz drop back into your throat.',
        'Keep your volume light and aim mentally slightly above every sustained vowel.',
      ],
      rightFeel: 'Crisp, bright forward vibration behind your nose and cheeks.',
      avoid: 'Swallowing vowels deep in the throat or singing heavy and dark on held notes.',
    },
  },
  {
    id: 'bridge',
    duration: 120,
    zh: {
      tag: '换声断层',
      title: '「轻气过换声区」顺滑过渡',
      cue: '破音点前 2 个音提前收轻音量 → 哭泣开喉 + 鼻梁挂音 → 连贯气流滑过去。',
      steps: [
        '在平时容易破音的位置前 2 个音，就主动把音量降下来、声音轻一点。',
        '保持轻微哭泣表情开喉，同时让声音轻挂在鼻梁上。',
        '用一条连续不断的气流平稳滑过换声点，绝不在拐点猛推。',
      ],
      rightFeel: '真假声过渡像滑梯一样顺滑，没有突然断层或音量暴涨。',
      avoid: '把笨重的大音量真声硬拖过换声点导致破音。',
    },
    en: {
      tag: 'Passaggio Blend',
      title: 'Light-Airflow Bridge Smooth',
      cue: 'Lower volume 2 notes before your break → Keep "cry" space + nose placement → Continuous air.',
      steps: [
        'Dial your volume down 2 notes BEFORE the spot where your voice normally cracks.',
        'Maintain a subtle cry expression while keeping the tone hung lightly on your nose bridge.',
        'Slide smoothly across the register break on one unbroken stream of air.',
      ],
      rightFeel: 'Smooth, connected glide with no sudden volume jump or hollow flip.',
      avoid: 'Dragging heavy, shouted chest weight straight up into your vocal break.',
    },
  },
  {
    id: 'cry',
    duration: 120,
    zh: {
      tag: '高音挤卡',
      title: '「哭泣表情」降喉位开喉急救',
      cue: '放松身体 → 轻微哭泣表情打开喉咙 → 声音轻 30% → 用气带出声音。',
      steps: [
        '先放松肩膀和下巴，保持下巴水平（绝对不要仰头伸脖子追高音）。',
        '做一个轻轻“快哭了”的哭泣表情，立刻感受喉位自然下降、喉咙打开。',
        '把高音句的音量收轻到 70%，用平稳气流带出来，绝不靠嗓子硬喊。',
      ],
      rightFeel: '喉咙后方感觉凉爽宽敞，脖子青筋不暴起。',
      avoid: '越唱高音越用力喊，或者仰起下巴硬挤。',
    },
    en: {
      tag: 'High Notes',
      title: 'Cry Expression Throat Opener',
      cue: 'Relax body → Gentle "cry" expression → Sing 30% lighter → Let airflow carry the sound.',
      steps: [
        'Drop your shoulders, unclench your jaw, and keep your chin level (never tilt your head up).',
        'Make a subtle "about to cry / sob" facial expression — feel your larynx gently drop and open.',
        'Sing the high phrase at 70% volume, letting steady air carry the note instead of pushing.',
      ],
      rightFeel: 'Cool, open space at the back of your throat with zero neck veins popping.',
      avoid: 'Pushing louder or stretching your chin upward to chase the high note.',
    },
  },
];

let warmupTimer = null;

export function initWarmupsUI() {
  const grid = document.getElementById('warmupsGrid');
  if (!grid) return;
  const zh = isZh();

  // 极简暗黑卡片：默认仅展示「编号标签 + 标题 + 一句话口诀 + 开始按钮」，步骤默认折叠零字墙
  grid.innerHTML = WARMUPS.map((item, idx) => {
    const w = zh ? item.zh : item.en;
    const num = String(idx + 1).padStart(2, '0');
    return `
    <div class="studio-card rounded-2xl hover:border-[#61EFCA]/35 p-5 flex flex-col justify-between gap-4 transition">
      <div>
        <div class="flex items-center justify-between text-xs text-zinc-500 mb-2">
          <span class="font-mono">${num} · <span class="text-[#61EFCA] font-sans font-semibold">${w.tag}</span></span>
          <span class="font-mono">${item.duration}${zh ? '秒' : 's'}</span>
        </div>
        <h4 class="font-semibold text-[15px] text-white mb-1.5">${w.title}</h4>
        <p class="text-xs text-zinc-400 leading-relaxed">${w.cue}</p>

        <details class="mt-3 group">
          <summary class="cursor-pointer select-none text-[11px] text-zinc-500 hover:text-zinc-300 list-none flex items-center gap-1">
            <span>${zh ? '查看练习要点' : 'View steps'}</span>
            <span class="transition-transform group-open:rotate-180">▾</span>
          </summary>
          <div class="mt-2.5 pt-2.5 border-t border-white/[0.06] space-y-1.5 text-xs text-zinc-400 leading-relaxed">
            ${w.steps.map((s, i) => `<div>${i + 1}. ${s}</div>`).join('')}
            <div class="pt-1 text-[11px] text-zinc-500">${zh ? '体感：' : 'Feel: '}${w.rightFeel}</div>
          </div>
        </details>
      </div>

      <button data-warmup-id="${item.id}" class="warmup-start-btn w-full py-2.5 rounded-xl bg-white/[0.06] hover:bg-[#61EFCA] text-zinc-200 hover:text-[#06211B] text-xs font-semibold transition cursor-pointer">
        ▶ ${zh ? '开始跟练' : 'Start'}
      </button>
    </div>`;
  }).join('');

  grid.querySelectorAll('.warmup-start-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-warmup-id');
      const item = WARMUPS.find((x) => x.id === id);
      if (!item) return;
      startWarmupCountdown(item);
    });
  });
}

function startWarmupCountdown(item) {
  clearInterval(warmupTimer);
  const banner = document.getElementById('activeWarmupBanner');
  const titleEl = document.getElementById('activeWarmupTitle');
  const timeEl = document.getElementById('activeWarmupTime');
  const cueEl = document.getElementById('activeWarmupCue');
  const stopBtn = document.getElementById('stopWarmupBtn');
  if (!banner) return;

  const w = isZh() ? item.zh : item.en;
  let remaining = item.duration;
  banner.classList.remove('hidden');
  titleEl.textContent = w.title;
  cueEl.textContent = w.cue;

  const update = () => {
    const m = Math.floor(remaining / 60);
    const s = remaining % 60;
    timeEl.textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };
  update();

  warmupTimer = setInterval(() => {
    remaining--;
    if (remaining <= 0) {
      clearInterval(warmupTimer);
      timeEl.textContent = isZh() ? '完成 ✓' : 'DONE ✓';
      return;
    }
    update();
  }, 1000);

  stopBtn.onclick = () => {
    clearInterval(warmupTimer);
    banner.classList.add('hidden');
  };
}

// 底部 Suno 风格精准 Web Audio 节拍器 (60-140 BPM)
export function initMetronome() {
  const toggleBtn = document.getElementById('metroToggleBtn');
  const bpmRange = document.getElementById('metroBpmRange');
  const bpmLabel = document.getElementById('metroBpmLabel');
  if (!toggleBtn || !bpmRange || !bpmLabel) return;

  let running = false;
  let timer = null;
  let metroCtx = null;
  let beat = 0;

  const playClick = () => {
    if (!metroCtx) metroCtx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = metroCtx.createOscillator();
    const gain = metroCtx.createGain();
    osc.frequency.value = beat % 4 === 0 ? 1100 : 780;
    gain.gain.setValueAtTime(0.18, metroCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, metroCtx.currentTime + 0.045);
    osc.connect(gain);
    gain.connect(metroCtx.destination);
    osc.start();
    osc.stop(metroCtx.currentTime + 0.05);
    beat++;
  };

  const restartInterval = () => {
    clearInterval(timer);
    const ms = Math.round(60000 / Number(bpmRange.value || 90));
    playClick();
    timer = setInterval(playClick, ms);
  };

  bpmRange.addEventListener('input', () => {
    bpmLabel.textContent = `${bpmRange.value} BPM`;
    if (running) restartInterval();
  });

  toggleBtn.addEventListener('click', () => {
    const zh = isZh();
    if (running) {
      running = false;
      clearInterval(timer);
      toggleBtn.textContent = zh ? '▶ 节拍器' : '▶ Metronome';
      toggleBtn.classList.remove('bg-rose-500', 'text-white');
      toggleBtn.classList.add('mint-cta');
    } else {
      running = true;
      beat = 0;
      restartInterval();
      toggleBtn.textContent = zh ? '⏹ 停止节拍' : '⏹ Stop Beat';
      toggleBtn.classList.remove('mint-cta');
      toggleBtn.classList.add('bg-rose-500', 'text-white');
    }
  });
}
