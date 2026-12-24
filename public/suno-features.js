import { mobilePlayback, guideEnvelope } from './practice-audio.js?v=162';
import { ensureAudioSession, resumePlaybackContext, closeAudioContext } from './mic.js?v=178';
import {createPair} from './take-pair.js?v=178';
// VocoFix — 扩展功能模块（完整中英双语支持）：
// 1. 专项练习（1:1 复刻参考站 3 列 × 2 行艺术环纹 6 卡 + 6 套原版跟练倒计时弹窗与示范音）
// 2. 音域与声部智能匹配
// 3. 精准 Web Audio 双时钟前瞻节拍器（40–210 BPM，硬件采样时钟 <0.1ms 零抖动）
// 4. 本地 IndexedDB 练习历史库（原声永久保存、播放、导出、删除）
import { isZh } from './i18n.js?v=174';

const HISTORY_NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
function formatHistoryRange(item, zh) {
  if (Number.isFinite(item?.lowMidi) && Number.isFinite(item?.highMidi) && item.lowMidi > 0 && item.highMidi > 0) {
    const fmt = (m) => {
      const i = Math.round(m);
      return HISTORY_NOTE_NAMES[((i % 12) + 12) % 12] + (Math.floor(i / 12) - (zh ? 2 : 1));
    };
    const lo = fmt(item.lowMidi);
    const hi = fmt(item.highMidi);
    return lo === hi ? lo : `${lo} – ${hi}`;
  }
  return item?.vocalRange || '—';
}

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

const ICON_PLAY = `<svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>`;
const ICON_STOP = `<svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>`;
const ICON_SAVE = `<svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`;
const ICON_DEL = `<svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>`;

export function stopHistoryAudio() {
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
    activeHistoryBtn.innerHTML = `${ICON_PLAY}<span>${isZh() ? '播放' : 'Play'}</span>`;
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
    measurementVersion:report.version,overallScore:report.overallScore,reference:report.reference,
    seconds:report.acousticStats?.durationSec,held:report.held,longWidth:report.longWidth,levelChange:report.levelChange,leaps:report.leaps,
    lowMidi: report.lowMidi || 0,
    highMidi: report.highMidi || 0,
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
  try{localStorage.setItem(HISTORY_KEY,JSON.stringify(list.slice(0,30)))}
  catch(err){if(savedAudio)await deleteAudioBlob(id);throw err}
  for(const old of list.slice(30))if(old.hasAudio)await deleteAudioBlob(old.id);
  renderHistoryList();
  document.dispatchEvent(new Event('vfHistory'));
  if(audioBlob&&!savedAudio)throw Error('Audio storage unavailable');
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
    item.measurementVersion===4?(item.reference+' ±25¢ · '+item.overallScore+(Number.isFinite(item.overallScore)?'%':'')):'Legacy · '+item.overallScore,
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
  stopHistoryAudio();
  const container = document.getElementById('historyList');
  if (!container) return;
  const zh = isZh();
  const list = getDiagnosisHistory();
  const recents=document.getElementById('recentItems');
  document.querySelector('#recentNav summary').textContent=zh?'最近练习':'Recent practice';
  recents.replaceChildren();
  for (const item of list.slice(0,8)) {
    const entry=document.createElement('button');
    entry.type='button';
    entry.dataset.record=item.id;
    entry.textContent=item.title || item.topIssue;
    entry.title=entry.textContent;
    const time=document.createElement('small');
    time.textContent=item.ts;
    entry.append(time);
    recents.append(entry);
  }
  if (!list.length) {
    const hint=document.createElement('p');
    hint.textContent=zh?'暂无练习记录':'No recent practice';
    recents.append(hint);
    container.innerHTML = `
      <div class="studio-card rounded-2xl p-8 text-center">
        <svg width="40" height="40" class="mx-auto mb-4" viewBox="0 0 40 40" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M6 17v6m7-12v18m7-24v30m7-22v14m7-10v6"/></svg>
        <p class="text-sm text-zinc-400">${zh ? '还没有练习记录。' : 'No vocal checks yet.'}</p>
        <p class="text-xs text-zinc-500 mt-1">${zh ? '录一段清唱，就可以在这里回听。' : 'Run your first 30s diagnosis and your score progression & audio will be saved here.'}</p>
        <button id="firstTake" class="mint-cta mt-5">${zh?'去录音':'Record'}</button>
      </div>`;
    container.querySelector('#firstTake').onclick=()=>document.getElementById('tabDiagBtn').click();
    return;
  }

  const esc = value => String(value ?? '—').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  container.innerHTML = `
    <div class="library-bar">
      <strong>${list.length} ${zh?'条录音记录':'recordings'}</strong>
      <button id="exportAllHistoryBtn">${ICON_SAVE}<span>${zh?'导出报告':'Reports'}</span></button>
      <button id="clearAllHistoryBtn">${zh?'清空':'Clear all'}</button>
    </div>
    <div class="library-rows">${list.map(item=>{
      const id=Number(item.id);
      const title=esc(item.title || item.topIssue);
  const metrics=item.measurementVersion===4?[
    [zh?'对照':'Reference',item.reference],[zh?'长音':'Hold',item.held?item.held+'s':'—'],
    [zh?'长音跨度':'Spread',item.longWidth==null?'—':item.longWidth+'¢'],[zh?'跳进':'Leaps',item.leaps??'—']
  ]:[[zh?'旧版报告':'Earlier version',item.measurementVersion||1]];
      return `<article class="history-dark-card">
        <div class="take-main">
          <button class="play-history-btn" data-play-id="${id}" ${item.hasAudio?'':'disabled'}>${ICON_PLAY}<span>${item.hasAudio?(zh?'播放':'Play'):(zh?'无音频':'No audio')}</span></button>
          <div class="take-title"><h3 title="${title}">${title}</h3>
            <div><time>${esc(item.ts)}</time><span>${esc(formatHistoryRange(item, zh))}</span></div>
          </div>
    <div class="take-score"><strong>${esc(item.overallScore)}</strong><small>${item.measurementVersion===4?(Number.isFinite(item.overallScore)?'%':''):(zh?'旧版':'Legacy')}</small></div>
        </div>
        <div class="take-tools">
          <button class="save-history-btn" data-save-id="${id}">${ICON_SAVE}${zh?'保存':'Save'}</button>
          <button class="del-history-btn" data-del-id="${id}">${ICON_DEL}${zh?'删除':'Delete'}</button>
        </div>
        <details class="take-report"><summary>${zh?'查看详情':'Details'}</summary>
          <dl>${metrics.map(([name,val])=>`<div><dt>${name}</dt><dd>${esc(val)}</dd></div>`).join('')}</dl>
    <p>${esc(item.coachSummary||'')}</p>
          ${item.drillName?`<p>${zh?'建议练习':'Suggested drill'} · ${esc(item.drillName)}</p>`:''}
        </details>
      </article>`;
    }).join('')}</div>`;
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
        btn.innerHTML = `${ICON_PLAY}<span>${zh ? '无音频' : 'No Audio'}</span>`;
        return;
      }
      const url = URL.createObjectURL(blob);
      ensureAudioSession('playback');
      const audio = new Audio(url);
      audio._url = url;
      activeHistoryAudio = audio;
      activeHistoryBtn = btn;
      btn.innerHTML = `${ICON_STOP}<span>${zh ? '停止' : 'Stop'}</span>`;
      audio.onended = () => stopHistoryAudio();
      try {
        await audio.play();
      } catch {
        try {
          const ctx = new (window.AudioContext || window.webkitAudioContext)();
          if(!await resumePlaybackContext(ctx)){closeAudioContext(ctx);throw Error('Audio session suspended')}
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
          btn.innerHTML = `${ICON_PLAY}<span>${zh ? '失败' : 'Error'}</span>`;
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
      if (!confirm(zh?'删除这条练习记录和原声？':'Delete this recording and report?')) return;
      const id = Number(btn.getAttribute('data-del-id'));
      const next = getDiagnosisHistory().filter((x) => x.id !== id);
    localStorage.setItem(HISTORY_KEY,JSON.stringify(next));document.dispatchEvent(new Event('vfHistory'));
      await deleteAudioBlob(id);
      renderHistoryList();
    });
  });

  document.getElementById('clearAllHistoryBtn')?.addEventListener('click', async () => {
    stopHistoryAudio();
    if (!confirm(zh?'清空全部练习记录和录音？此操作无法撤销。':'Delete all recordings and reports? This cannot be undone.')) return;
    localStorage.setItem(HISTORY_KEY,'[]');document.dispatchEvent(new Event('vfHistory'));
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

// ======================== 1:1 复刻参考站「专项练习」3 列 × 2 行艺术环纹卡片 + 6 套原版跟练弹窗 ========================
// 生成参考站同款 54 圈旋转椭圆环状声学几何线框 SVG（每张卡片扭转几何各具辨识度）
function buildTorusRingSvg(color, variant) {
  const parts = [];
  const count = 48;
  for (let i = 0; i < count; i++) {
    const t = (i / count) * Math.PI * 2;
    const deg = (i * 180) / count;
    let cx = 0;
    let cy = 0;
    let rx = 44;
    let ry = 22;
    if (variant === 0) {
      // 轻声哼鸣：平滑对称圆环
      cx = Math.cos(t) * 24;
      cy = Math.sin(t) * 14;
      rx = 34;
      ry = 22;
    } else if (variant === 1) {
      // 五度滑音：莫比乌斯扭转环
      cx = Math.cos(t) * 22;
      cy = Math.sin(t * 2) * 14;
      rx = 38;
      ry = 18;
    } else if (variant === 2) {
      // 长音保持：三叶结涡环
      cx = Math.cos(t) * 20 + Math.cos(t * 2) * 8;
      cy = Math.sin(t) * 20 - Math.sin(t * 2) * 8;
      rx = 34;
      ry = 18;
    } else if (variant === 3) {
      // 唇颤音：深邃声波花环
      cx = Math.cos(t) * 22;
      cy = Math.sin(t) * 22;
      rx = 36;
      ry = 16;
    } else if (variant === 4) {
      // 三音模唱：星形波纹环
      cx = Math.cos(t) * 20;
      cy = Math.sin(t) * 20;
      rx = 38;
      ry = 20;
    } else {
      // 句尾收音：菱形收敛环
      cx = Math.cos(t) * 18;
      cy = Math.sin(t) * 18;
      rx = 40;
      ry = 17;
    }
    const opacity = (0.14 + 0.36 * (0.5 + 0.5 * Math.sin(t + variant))).toFixed(2);
    parts.push(
      `<ellipse cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="${rx}" ry="${ry}" transform="rotate(${deg.toFixed(1)} ${cx.toFixed(1)} ${cy.toFixed(1)})" stroke="${color}" stroke-width="0.95" stroke-opacity="${opacity}"/>`
    );
  }
  return `<svg class="ex-art" viewBox="-85 -85 170 170" fill="none" aria-hidden="true">${parts.join('')}</svg>`;
}

const WARMUPS = [
  {
    id: 'hum',
    aliases: ['wakeup', 'hum'],
    duration: 90,
    color: '#54ecc5',
    tint: '#54ecc524',
    variant: 0,
    refNotes: [293.66], // D4
    zh: {
      title: '轻声哼鸣',
      problem: '起音总是太硬',
      tag: '轻声哼鸣 · 嗯 → 妈 · 每组 3 次',
      cue: '选一句开头容易冲的歌词，先按平时的唱法唱一次。',
      steps: ['双唇轻合，用说话的音量哼「嗯」两拍，停两拍，做 3 次。', '同一个音上唱「嗯—妈」，各两拍。张嘴时别突然加大音量。', '把「妈」换成歌词第一个字，接着唱完整句。两次之间留一口气。'],
      check: '听第一个字。能清楚起音、没有突兀的重音就可以。仍然太重，就先哼一拍再接字。',
    },
    en: {
      title: 'Gentle Hum',
      tag: 'Warm-Up',
      cue: 'Pick a speech-comfortable pitch and hum softly with closed lips ("mm").',
      steps: [
        'Pick a speech-comfortable pitch and hum softly with closed lips ("mm").',
        'Feel a light buzz on your lips and nose bridge while shoulders stay relaxed.',
        'Sustain gently for 4–6 seconds on steady air, breathe silently, and repeat.',
      ],
    },
  },
  {
    id: 'glide5',
    aliases: ['bridge', 'cry', 'glide5'],
    duration: 120,
    color: '#ad99ff',
    tint: '#ad99ff24',
    variant: 1,
    refNotes: [261.63, 392.0, 261.63], // C4 -> G4 -> C4 五度示范
    zh: {
      title: '五度滑音',
      problem: '一到高音就断',
      tag: '五度滑音 · 呜 · 1 ↗ 5 ↘ 1',
      cue: '找出歌词里跨度最大的两个字，选一个轻松的起音。',
      steps: ['听低、高、低三个音，用「呜」分别唱出来。高音吃力就把整组移低。', '用两拍滑上去、两拍滑回来，像画一条弧线。唱完停四拍，再做两次。', '先用「呜」滑过那两个字的旋律，再换回原词，保持相同音量。'],
      check: '听中间有没有断开，最高点有没有突然变响。断开就先缩到三度，再逐渐拉开。',
    },
    en: {
      title: '5th Smooth Glide',
      tag: 'Register Blend',
      cue: 'Listen to the guide, then start gently on "oo" in a comfortable pitch.',
      steps: [
        'Listen to the guide, then start gently on "oo" in a comfortable pitch.',
        'Keep subtle open-throat space as you glide up a 5th and smoothly back down.',
        'Sing 30% lighter through the bridge on one unbroken stream of air.',
      ],
    },
  },
  {
    id: 'sustain',
    aliases: ['nose', 'sustain'],
    duration: 90,
    color: '#ffaf69',
    tint: '#ffaf6924',
    variant: 2,
    refNotes: [329.63], // E4
    zh: {
      title: '长音保持',
      problem: '长音越唱越低',
      tag: '长音保持 · 啊 · 4 拍延长',
      cue: '挑一个拖长的字，听清参考音，选舒服的八度。',
      steps: ['轻唱「啊」四拍，休息四拍。再听一次参考音，重复两次。', '保持相同音量，把「啊」延到六拍。唱完马上再听参考音，比较尾音。', '换成歌词里的长音字。先延长元音，最后一拍再收字。'],
      check: '比较第一拍和最后一拍。尾音变低就先缩回四拍，稳定后再多唱一拍。',
    },
    en: {
      title: 'Sustained Note',
      tag: 'Pitch Stability',
      cue: 'Hear the reference once, then match it on "ah" (or a comfortable octave).',
      steps: [
        'Hear the reference once, then match it on "ah" (or a comfortable octave).',
        'Keep tone lightly forward on your nose bridge for 6 steady seconds.',
        'Hold gentle rib support through the release so the tail never drops flat.',
      ],
    },
  },
  {
    id: 'trill',
    aliases: ['fatigue', 'trill'],
    duration: 90,
    color: '#77c8ff',
    tint: '#77c8ff24',
    variant: 3,
    refNotes: [293.66, 329.63, 392.0], // D4-E4-G4
    zh: {
      title: '唇颤音',
      problem: '唱半句就没气',
      tag: '唇颤音 · 唇颤 → 呜 · 一口气',
      cue: '选一句经常中途换气的歌词，在自然停顿处定好换气点。',
      steps: ['放松双唇，轻吹出「嘟噜」两拍，停两拍。双唇不振动就改用「呜」。', '跟着三个参考音连唱，一口气走完，停四拍。保持轻声，重复 3 次。', '用唇颤或「呜」唱这句旋律，再换回歌词，只在定好的位置换气。'],
      check: '听最后两个字是否还清楚。若要挤着唱，就提前换气，把长句拆成两段。',
    },
    en: {
      title: 'Lip Trill',
      tag: 'Easy Onset',
      cue: 'Close your lips gently and blow a short, relaxed "brrr" buzz.',
      steps: [
        'Close your lips gently and blow a short, relaxed "brrr" buzz.',
        'Turn it into an even continuous trill gliding smoothly across 5 notes.',
        'If the trill cuts out, release jaw/throat tension and restart on steady air.',
      ],
    },
  },
  {
    id: 'triad',
    aliases: ['triad'],
    duration: 120,
    color: '#ef8daf',
    tint: '#ef8daf24',
    variant: 4,
    refNotes: [261.63, 329.63, 392.0], // C4-E4-G4 三音模唱
    zh: {
      title: '三音模唱',
      problem: '跳进总唱不准',
      tag: '三音模唱 · 听唱 · 1 – 3 – 5',
      cue: '先听完整组再唱，留意中间音和最高音。',
      steps: ['听完参考音，用「啦」唱 1、3、5，每音一拍。唱完再听一遍。', '先单练 1 到 3，再单练 3 到 5。每次直接落在目标音上，避免滑过去。', '闭眼再听一组，等琴声停下后独立唱 3 遍，每遍之间休息两拍。'],
      check: '听第二个音是否要拐一下才唱准。若需要，放慢速度单练前两个音。',
    },
    en: {
      title: '3-Note Echo',
      tag: 'Ear & Pitch Match',
      cue: 'Listen to the 3-note guide first and hear the exact distance between notes.',
      steps: [
        'Listen to the 3-note guide first and hear the exact distance between notes.',
        'Sing 1 – 3 – 5 cleanly on light "mee" or "la", centering each pitch.',
        'Pause, re-check the guide tone, and refine any note that drifted.',
      ],
    },
  },
  {
    id: 'ending',
    aliases: ['breath', 'ending'],
    duration: 90,
    color: '#e9da79',
    tint: '#e9da7924',
    variant: 5,
    refNotes: [261.63], // C4
    zh: {
      title: '句尾收音',
      problem: '句尾收不干净',
      tag: '句尾收音 · 咿 · 3 拍唱 1 拍停',
      cue: '选一句尾字容易拖散的歌词，轻拍四下找节奏。',
      steps: ['用「咿」唱三拍，第四拍安静。保持前三拍音量一致，重复 3 次。', '换成尾字，前两拍延长元音，第三拍收字，第四拍留白。', '从尾字往前多唱两个字，再唱完整句。每次都在同一拍停下。'],
      check: '听第四拍是否安静，停下前有没有掉音。若尾音下滑，先把三拍缩成两拍。',
    },
    en: {
      title: 'Phrase Ending Control',
      tag: 'Dynamic Support',
      cue: 'Pick one familiar lyric line and speak it naturally once first.',
      steps: [
        'Pick one familiar lyric line and speak it naturally once first.',
        'Take a low quiet breath and sing opening words 20% lighter to save air.',
        'Sustain the final word evenly and taper cleanly without collapsing breath.',
      ],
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

let guideContext, pairUI;
function silenceGuide() {
  guideContext?.close().catch(()=>{});
  guideContext=null;
}
async function playGuideToneSequence(freqs = [293.66]) {
  try {
    silenceGuide();ensureAudioSession('playback');
    const ctx = guideContext = new (window.AudioContext || window.webkitAudioContext)();
    if(!await resumePlaybackContext(ctx)){if(ctx===guideContext)silenceGuide();return}
    if(ctx!==guideContext)return;
    const list = Array.isArray(freqs) && freqs.length ? freqs : [293.66];
    const stepDur = list.length === 1 ? 1.25 : 0.48;
    const baseNow = ctx.currentTime;

    list.forEach((freq, idx) => {
      const start = baseNow + idx * (stepDur * 0.92);
      const osc = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const g = ctx.createGain();
      const g2 = ctx.createGain();
      osc.type = 'sine';
      osc2.type = 'triangle';
      osc.frequency.value = freq;
      osc2.frequency.value = freq * 2;
      g2.gain.value = mobilePlayback ? 0.28 : 0.16;
      guideEnvelope(g.gain, start, stepDur, 0.035);
      osc.connect(g);
      osc2.connect(g2).connect(g);
      g.connect(ctx.destination);
      osc.start(start);
      osc2.start(start);
      osc.stop(start + stepDur + 0.04);
      osc2.stop(start + stepDur + 0.04);
    });
    setTimeout(() => ctx.close().catch(() => {}), (list.length * stepDur + 0.4) * 1000);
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
  const timeEl = document.getElementById('warmupModalTime');
  const progEl = document.getElementById('warmupModalProgress');
  const cueEl = document.getElementById('warmupModalCue');
  const goBtn = document.getElementById('warmupModalGoBtn');

  if (titleEl) titleEl.textContent = zh ? w.problem + ' · ' + w.title : w.title;
  if (timeEl) timeEl.textContent = warmupRemaining <= 0 ? (zh ? '完成 ✓' : 'DONE ✓') : fmtMMSS(warmupRemaining);
  if (progEl) progEl.style.width = `${pct}%`;

  const stepIdx = Math.min(w.steps.length - 1, Math.floor((elapsed / Math.max(1, warmupItem.duration)) * w.steps.length));
  const done = warmupRemaining <= 0;
  if (cueEl) cueEl.textContent = done ? (zh ? '唱回原句，听一听有什么变化。' : 'Repeat the original phrase.') : w.cue;
  const plan = document.getElementById('lessonSteps');
  const key = [warmupItem.id,zh,stepIdx,done].join('/');
  if (plan.dataset.key !== key) {
    plan.dataset.key = key;
    plan.innerHTML = w.steps.map((step,i) => '<li class="' + (done || i < stepIdx ? 'passed' : i === stepIdx ? 'current' : '') + '"><b>' + (done || i < stepIdx ? '✓' : i+1) + '</b><span>' + step + '</span></li>').join('');
    document.getElementById('listenCheck').textContent = zh ? '回听要点 · ' + w.check : 'Listen back · Compare the same phrase at the same volume.';
  }

  if (goBtn) {
    if (warmupRemaining <= 0) {
      goBtn.textContent = zh ? '再练一遍' : 'Practice Again';
    } else if (warmupRunning) {
      goBtn.textContent = zh ? '暂停' : 'Pause';
    } else if (warmupRemaining < warmupItem.duration) {
      goBtn.textContent = zh ? '继续跟练' : 'Resume';
    } else {
      goBtn.textContent = zh ? '开始跟练' : 'Start Practice';
    }
  }
}

export function openWarmupModalById(id, autoStart = false) {
  const item =
    WARMUPS.find((x) => x.id === id || (x.aliases && x.aliases.includes(id))) || WARMUPS[0];
  if (!item) return;
  stopWarmupTimer();
  bindWarmupModalOnce();
  silenceGuide();
  pairUI.open(item.id, isZh());
  warmupItem = item;
  warmupRemaining = item.duration;

  const modal = document.getElementById('warmupGuideModal');
  if (modal) {
    modal.classList.remove('hidden');
    modal.classList.add('flex');
    modal.firstElementChild.scrollTop = 0;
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
  pairUI.quiet();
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

export function isWarmupCaptureBusy(){return Boolean(pairUI?.isCaptureBusy())}
export function resetWarmupPlayback(){if(isWarmupCaptureBusy())return false;silenceGuide();pairUI?.resetPlayback();return true}
let warmupModalBound = false;
function bindWarmupModalOnce() {
  if (warmupModalBound) return;
  warmupModalBound = true;
  pairUI = createPair(document.getElementById('takePair'),()=>{
    silenceGuide();
    stopWarmupTimer();
    renderWarmupModalState();
  });
  const closeModal = () => {
    pairUI.close();
    silenceGuide();
    stopWarmupTimer();
    const modal = document.getElementById('warmupGuideModal');
    modal?.classList.add('hidden');
    modal?.classList.remove('flex');
  };
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape' && !document.getElementById('warmupGuideModal').classList.contains('hidden')) closeModal();
  });
  document.getElementById('closeWarmupModalBtn')?.addEventListener('click', closeModal);
  document.getElementById('warmupGuideModal')?.addEventListener('click', (e) => {
    if (e.target?.id === 'warmupGuideModal') closeModal();
  });
  document.getElementById('warmupModalRefBtn')?.addEventListener('click', () => {
    pairUI.quiet();
    playGuideToneSequence(warmupItem?.refNotes || [293.66]);
  });
  document.getElementById('warmupModalGoBtn')?.addEventListener('click', toggleWarmupModalRun);
}

export function initWarmupsUI() {
  bindWarmupModalOnce();
  const grid = document.getElementById('warmupsGrid');
  if (!grid) return;
  const zh = isZh();

  // 1:1 复刻参考站 3 列 × 2 行艺术环纹大卡片
  grid.innerHTML = WARMUPS.map((item) => {
    const w = zh ? item.zh : item.en;
    return `
      <button type="button" data-warmup-id="${item.id}" class="warmup-start-btn exercise-card" style="--c:${item.color};--tint:${item.tint}">
        ${buildTorusRingSvg(item.color, item.variant)}
        <b class="ex-title">${w.problem || w.title}</b>
        <small class="ex-tag">${w.tag}</small>
        <span class="ex-meta">
          <span class="ex-play"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4l13 8-13 8z"/></svg></span>
          <span class="font-mono font-semibold text-white">${fmtMMSS(item.duration)}</span>
        </span>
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

// ======================== 精准 Web Audio 双时钟前瞻节拍器（Two-Clock Lookahead Scheduler，零累积漂移） ========================
// BPM 以拍号分母对应的音符为一拍；复拍子每组三个八分音增加次重音。
export const METRO_METERS=Object.freeze({
  '2/2':{beats:2,unit:'𝅗𝅥',groups:[2]},
  '2/4':{beats:2,unit:'♩',groups:[2]},
  '3/4':{beats:3,unit:'♩',groups:[3]},
  '4/4':{beats:4,unit:'♩',groups:[4]},
  '5/4':{beats:5,unit:'♩',groups:[3,2]},
  '3/8':{beats:3,unit:'♪',groups:[3]},
  '6/8':{beats:6,unit:'♪',groups:[3,3]},
  '7/8':{beats:7,unit:'♪',groups:[2,2,3]},
  '9/8':{beats:9,unit:'♪',groups:[3,3,3]},
  '12/8':{beats:12,unit:'♪',groups:[3,3,3,3]}
});
export const METRO_ORDER=Object.freeze(Object.keys(METRO_METERS));
export function nextMetroMeter(current){
  const i=METRO_ORDER.indexOf(current);
  return METRO_ORDER[(i+1)%METRO_ORDER.length];
}
export function metroBeatStrength(meter,beat){
  const m=METRO_METERS[meter]||METRO_METERS['4/4'];
  const i=((beat%m.beats)+m.beats)%m.beats;
  if(i===0)return 2;
  let offset=0;
  for(const group of m.groups){offset+=group;if(offset===i&&offset<m.beats)return 1}
  return 0;
}
const clampBpm=value=>Math.max(40,Math.min(210,Math.round(Number(value)||90)));
// 圆盘从左下(225°)顺时针转过270°，底部留出空槽，空槽映射到较近的端点。
export function metroBpmFromAngle(angle){
  const offset=((angle-225)%360+360)%360;
  const progress=offset<=270?offset:offset<315?270:0;
  return clampBpm(40+progress*170/270);
}
export function metroSignedAngleDelta(from,to){return ((to-from+540)%360)-180}
export function scheduleMetronomeClicks(ctx, clockState, bpm, horizonSec = 0.10, gainScale = 1, activeOscs = null, meter = '4/4') {
  const safeBpm = Math.max(40, Math.min(210, Number(bpm) || 90));
  const periodSec = 60 / safeBpm;
  const scheduled = [];
  if (clockState.nextNoteTime < ctx.currentTime - 0.05) {
    clockState.nextNoteTime = ctx.currentTime + 0.005;
  }
  while (clockState.nextNoteTime < ctx.currentTime + horizonSec) {
    const t = clockState.nextNoteTime;
    const strength=metroBeatStrength(meter,clockState.beat);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.setValueAtTime(strength===2?1120:strength===1?940:780,t);
    gain.gain.setValueAtTime((strength===2 ? .36 : strength===1 ? .30 : .24)*gainScale,t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
    osc.connect(gain);
    gain.connect(ctx.destination);
    if (activeOscs) {
      activeOscs.add(osc);
      osc.onended = () => activeOscs.delete(osc);
    }
    osc.start(t);
    osc.stop(t + 0.055);
    scheduled.push({ beat: clockState.beat, time: t, strength });
    clockState.beat++;
    clockState.nextNoteTime += periodSec;
  }
  return scheduled;
}

export function initMetronome() {
  const el=id=>document.getElementById(id);
  const toggleBtn=el('metroToggleBtn'), bpmRange=el('metroBpmRange'), bpmLabel=el('metroBpmLabel'), dial=el('metroDial');
  const meterBtn=el('metroMeterBtn');
  const beatDots=el('metroBeatDots'),beatCounter=el('metroBeatCounter');
  if (!toggleBtn || !bpmRange || !bpmLabel || !dial || !beatDots || !beatCounter) return;

  let running=false,timer=null,metroCtx=null,runId=0,meter='4/4',bpm=clampBpm(bpmRange.value),drag=null;
  const activeOscs=new Set(),visualTimers=new Set(),clockState={beat:0,nextNoteTime:0};
  const definition=()=>METRO_METERS[meter];
  try{
    const saved=localStorage.getItem('vc_metro_meter'),speed=localStorage.getItem('vc_metro_bpm');
    if(Object.hasOwn(METRO_METERS,saved))meter=saved;
    if(speed!==null&&Number.isFinite(Number(speed)))bpm=clampBpm(speed);
  }catch{}
  const syncMeterA11y=()=>{
    if(!meterBtn)return;
    const m=definition(),groupText=m.unit+' × '+(m.groups.length>1?m.groups.join('+'):m.beats);
    meterBtn.title=isZh()?'点击切换拍号':'Tap to switch time signature';
    meterBtn.setAttribute('aria-label',isZh()?`当前拍号：${meter}（${groupText}），点击切换`:`Current meter: ${meter} (${groupText}), tap to switch`);
  };
  const syncLang=()=>{
    toggleBtn.textContent=running?(isZh()?'停止':'Stop'):(isZh()?'启动节拍器':'Start Metronome');
    dial.setAttribute('aria-label',isZh()?'旋转调节节拍速度':'Rotate to adjust tempo');
    syncMeterA11y();
  };
  const drawTempo=()=>{
    bpmRange.value=String(bpm);bpmLabel.textContent=String(bpm);
    const progress=(bpm-40)*270/170;
    dial.style.setProperty('--metro-progress',progress+'deg');
    dial.style.setProperty('--metro-angle',(225+progress)+'deg');
    dial.setAttribute('aria-valuenow',String(bpm));
    dial.setAttribute('aria-valuetext',bpm+' BPM');
  };
  const drawBeat=beat=>{
    const i=beat%definition().beats;
    for(const [j,dot] of Array.from(beatDots.children).entries())dot.classList.toggle('is-current',running&&i===j);
    beatCounter.textContent=(i+1)+' / '+definition().beats;
  };
  const drawMeter=()=>{
    const m=definition(),groupText=m.unit+' × '+(m.groups.length>1?m.groups.join('+'):m.beats);
    if(el('metroMeterLabel'))el('metroMeterLabel').textContent=meter;
    if(el('metroUnitLabel'))el('metroUnitLabel').textContent=m.unit;
    if(el('metroGrouping'))el('metroGrouping').textContent=groupText;
    syncMeterA11y();
    beatDots.replaceChildren(...Array.from({length:m.beats},(_,i)=>{
      const dot=document.createElement('span');
      dot.className='metroBeatDot '+(metroBeatStrength(meter,i)===2?'is-downbeat':metroBeatStrength(meter,i)===1?'is-group':'');
      return dot;
    }));
    drawBeat(0);
  };
  function clearScheduled(){
    for(const h of visualTimers)clearTimeout(h);
    visualTimers.clear();
    for(const osc of activeOscs){try{osc.stop()}catch{}}
    activeOscs.clear();
  }
  const ensureMetroCtx=async()=>{
    ensureAudioSession('playback');
    if(!metroCtx||metroCtx.state==='closed'){
      const Ctor=window.AudioContext||window.webkitAudioContext;
      try{metroCtx=new Ctor({latencyHint:'interactive'})}catch{metroCtx=new Ctor()}
    }
    const ctx=metroCtx;
    await resumePlaybackContext(ctx);
    return ctx;
  };
  const pumpScheduler=()=>{
    if(!running||!metroCtx||metroCtx.state!=='running')return;
    const token=runId;
    for(const click of scheduleMetronomeClicks(metroCtx,clockState,bpm,.10,mobilePlayback?1.32:1,activeOscs,meter)){
      const h=setTimeout(()=>{
        visualTimers.delete(h);
        if(running&&runId===token)drawBeat(click.beat);
      },Math.max(0,(click.time-metroCtx.currentTime)*1000));
      visualTimers.add(h);
    }
  };
  const startMetro=async()=>{
    const token=++runId;
    clearInterval(timer);clearScheduled();
    try{
      const ctx=await ensureMetroCtx();
      if(!running||token!==runId)return;
      if(ctx!==metroCtx||ctx.state!=='running'){stopMetro();if(ctx===metroCtx){metroCtx=null;closeAudioContext(ctx)}return}
      clockState.beat=0;clockState.nextNoteTime=ctx.currentTime+.015;
      pumpScheduler();timer=setInterval(pumpScheduler,25);
    }catch{if(token===runId)stopMetro()}
  };
  const stopMetro=()=>{
    running=false;++runId;
    clearInterval(timer);timer=null;clearScheduled();
    toggleBtn.classList.remove('bg-[#ff8993]','text-[#09221e]');
    toggleBtn.classList.add('mint-cta');toggleBtn.setAttribute('aria-pressed','false');
    dial.classList.remove('is-running');syncLang();drawBeat(0);
  };
  const setBpm=value=>{
    const next=clampBpm(value);if(next===bpm)return;
    bpm=next;drawTempo();try{localStorage.setItem('vc_metro_bpm',String(bpm))}catch{}
    if(running&&timer!==null&&metroCtx){
      const maxAhead=metroCtx.currentTime+60/bpm;
      if(clockState.nextNoteTime>maxAhead)clockState.nextNoteTime=maxAhead;
      pumpScheduler();
    }
  };
  const setMeter=value=>{
    if(!Object.hasOwn(METRO_METERS,value)||value===meter)return;
    meter=value;try{localStorage.setItem('vc_metro_meter',meter)}catch{}
    drawMeter();
    if(running&&timer!==null&&metroCtx?.state==='running'){
      // 切拍号时取消旧拍号的前瞻音符与视觉任务，从新的一小节首拍继续。
      ++runId;clearScheduled();clockState.beat=0;clockState.nextNoteTime=metroCtx.currentTime+.015;
      pumpScheduler();
    }
  };
  const pointAngle=e=>{
    const r=dial.getBoundingClientRect(),dx=e.clientX-r.left-r.width/2,dy=e.clientY-r.top-r.height/2;
    return {angle:(Math.atan2(dx,-dy)*180/Math.PI+360)%360,usable:Math.hypot(dx,dy)>r.width*.22,outer:Math.hypot(dx,dy)>r.width*.31};
  };
  dial.addEventListener('pointerdown',e=>{
    if(!e.isPrimary||e.button!==0)return;
    e.preventDefault();dial.focus({preventScroll:true});
    const p=pointAngle(e);
    if(p.outer)setBpm(metroBpmFromAngle(p.angle));
    drag={id:e.pointerId,angle:p.usable?p.angle:null,value:bpm};
    try{dial.setPointerCapture(e.pointerId)}catch{}
  });
  dial.addEventListener('pointermove',e=>{
    if(!drag||drag.id!==e.pointerId)return;
    e.preventDefault();const p=pointAngle(e);
    if(!p.usable){drag.angle=null;return}
    if(drag.angle!==null)drag.value=Math.max(40,Math.min(210,drag.value+metroSignedAngleDelta(drag.angle,p.angle)*170/270));
    drag.angle=p.angle;setBpm(drag.value);
  });
  const endDrag=e=>{if(drag?.id===e.pointerId)drag=null};
  for(const name of ['pointerup','pointercancel','lostpointercapture'])dial.addEventListener(name,endDrag);
  dial.addEventListener('keydown',e=>{
    const keys={ArrowUp:bpm+1,ArrowRight:bpm+1,ArrowDown:bpm-1,ArrowLeft:bpm-1,PageUp:bpm+10,PageDown:bpm-10,Home:40,End:210};
    if(Object.hasOwn(keys,e.key)){e.preventDefault();setBpm(keys[e.key])}
  });
  bpmRange.addEventListener('input',()=>setBpm(bpmRange.value));
  el('metroSlower').addEventListener('click',()=>setBpm(bpm-1));
  el('metroFaster').addEventListener('click',()=>setBpm(bpm+1));
  meterBtn?.addEventListener('click',()=>setMeter(nextMetroMeter(meter)));
  toggleBtn.addEventListener('click',()=>{
    if(running){stopMetro();return}
    running=true;toggleBtn.setAttribute('aria-pressed','true');
    toggleBtn.classList.remove('mint-cta');toggleBtn.classList.add('bg-[#ff8993]','text-[#09221e]');
    dial.classList.add('is-running');syncLang();startMetro();
  });
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&running)stopMetro()});
  drawTempo();drawMeter();syncLang();toggleBtn.setAttribute('aria-pressed','false');
  return {stop:stopMetro,syncLang,resetPlayback(){stopMetro();const stale=metroCtx;metroCtx=null;closeAudioContext(stale)}};
}
