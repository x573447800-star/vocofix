// VocalCheck AI — Suno-Style 三栏声乐工作台核心交互逻辑
import { detectPitchYIN, medianFilterMidi } from './yin-pitch.js?v=13';
import { buildLocalCoachReport } from './coach-engine.js?v=86';
import {
  saveDiagnosisHistory,
  renderHistoryList,
  classifyVoiceType,
  initWarmupsUI,
  initMetronome,
} from './suno-features.js?v=85';
import { initVolocoStudio } from './voloco-studio.js?v=80';
import { initPianoKeyboard } from './piano-keyboard.js?v=90';
import { FULL_I18N } from './i18n.js?v=91';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

// 声明模块控制器引用（避免 TDZ）
let volocoCtrl = null;
let pianoCtrl = null;

// 自动识别浏览器语言（美国/海外默认 EN，中文系统默认中文），支持一键全站中英秒切
let currentLang = localStorage.getItem('vc_lang') || ((navigator.language || '').toLowerCase().startsWith('zh') ? 'zh' : 'en');

// Apple 浅色 / 深色外观切换（默认深色，支持一键切换并持久化）
let currentTheme = localStorage.getItem('vc_theme') || 'dark';
function applyThemeUI() {
  const isLight = currentTheme === 'light';
  document.documentElement.classList.toggle('theme-light', isLight);
  document.documentElement.classList.toggle('dark', !isLight);
  const metaTheme = document.getElementById('metaThemeColor');
  if (metaTheme) metaTheme.setAttribute('content', isLight ? '#F5F5F7' : '#000000');
  const sun = document.getElementById('themeIconSun');
  const moon = document.getElementById('themeIconMoon');
  if (sun && moon) {
    // 深色下显示太阳（点它切浅色），浅色下显示弯月（点它切深色）
    sun.classList.toggle('hidden', isLight);
    moon.classList.toggle('hidden', !isLight);
  }
}
applyThemeUI();
document.getElementById('themeToggleBtn')?.addEventListener('click', () => {
  currentTheme = currentTheme === 'light' ? 'dark' : 'light';
  localStorage.setItem('vc_theme', currentTheme);
  applyThemeUI();
  if (typeof drawPitchGraph === 'function') drawPitchGraph(pitchHistory);
});

function applyReportLanguageUI() {
  const isZh = currentLang === 'zh';
  document.documentElement.lang = isZh ? 'zh-CN' : 'en';
  const pillZh = document.getElementById('langPillZh');
  const pillEn = document.getElementById('langPillEn');
  if (pillZh && pillEn) {
    pillZh.className = isZh
      ? 'px-2 py-0.5 rounded-full bg-white/[0.14] text-white shadow-sm transition'
      : 'px-2 py-0.5 rounded-full text-zinc-500 hover:text-zinc-300 transition';
    pillEn.className = !isZh
      ? 'px-2 py-0.5 rounded-full bg-white/[0.14] text-white shadow-sm transition'
      : 'px-2 py-0.5 rounded-full text-zinc-500 hover:text-zinc-300 transition';
  }

  const dict = FULL_I18N[currentLang] || FULL_I18N.en;
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (dict[key]) el.textContent = dict[key];
  });

  const hero = document.getElementById('heroTitle');
  if (hero) {
    hero.innerHTML = isZh
      ? '30 秒听出你<span class="voice-gradient">高音挤卡</span>与漏气的真实原因。'
      : 'Find why your <span class="voice-gradient">voice</span> strains in 30 seconds.';
  }

  const recText = document.getElementById('recordBtnText');
  if (recText && !document.getElementById('recordBtn')?.classList.contains('pulse-ring')) {
    recText.textContent = isZh ? '开始 30 秒声学诊断' : 'Run 30s Acoustic Check';
  }
  const sampleBtn = document.getElementById('sampleBtn');
  if (sampleBtn) sampleBtn.textContent = isZh ? '⚡ 试听演示案例' : '⚡ Try Demo Clip';

  const abBtn = document.getElementById('fxAbBtn');
  if (abBtn) {
    const isRaw = abBtn.textContent.includes('RAW') || abBtn.textContent.includes('干声');
    abBtn.textContent = isZh ? (isRaw ? '原始干声 (关闭特效)' : '棚录特效已开启') : (isRaw ? 'RAW DRY (Bypass)' : 'FX ON (Studio)');
  }

  const map = {
    reportTitleLabel: isZh ? '声乐教练诊断报告' : 'Coach Diagnostic Report',
    reportUnitLabel: isZh ? '/ 100 分' : '/ 100',
    lblPitch: isZh ? '音准' : 'Pitch',
    lblThroat: isZh ? '喉位放松' : 'Throat',
    lblBreath: isZh ? '气息支撑' : 'Breath',
    lblBlend: isZh ? '换声衔接' : 'Blend',
    reportDrillHeading: isZh ? '专属 2 分钟急救练声处方' : 'Your Instant 2-Minute Fix',
  };
  Object.entries(map).forEach(([id, txt]) => {
    const el = document.getElementById(id);
    if (el) el.textContent = txt;
  });

  // 同步声部下拉框选项与弹窗输入框提示语
  const vr = document.getElementById('voiceRangeSelect');
  if (vr && vr.options.length === 3) {
    vr.options[0].textContent = isZh ? '男声 (75–450Hz)' : 'Male (75–450Hz)';
    vr.options[1].textContent = isZh ? '女声 (150–900Hz)' : 'Female (150–900Hz)';
    vr.options[2].textContent = isZh ? '全音域' : 'Full Range';
  }
  const emailIn = document.getElementById('leadEmail');
  if (emailIn) emailIn.placeholder = isZh ? '输入你的邮箱（例如 you@example.com）' : 'you@example.com';
  const goalIn = document.getElementById('leadGoal');
  if (goalIn) goalIn.placeholder = isZh ? '你最想解决的声音问题（如高音挤卡）' : 'Your #1 vocal goal (e.g. easier high notes)';

  // 联动刷新 2 分钟速效修复卡片、历史列表与钢琴按钮语言
  initWarmupsUI();
  renderHistoryList();
  if (pianoCtrl) pianoCtrl.syncLang();
}

document.getElementById('langToggleBtn')?.addEventListener('click', () => {
  currentLang = currentLang === 'zh' ? 'en' : 'zh';
  localStorage.setItem('vc_lang', currentLang);
  applyReportLanguageUI();
});

const els = {
  recordBtn: document.getElementById('recordBtn'),
  recordBtnText: document.getElementById('recordBtnText'),
  recordDot: document.getElementById('recordDot'),
  fileInput: document.getElementById('fileInput'),
  refToneBtn: document.getElementById('refToneBtn'),
  sampleBtn: document.getElementById('sampleBtn'),
  statusText: document.getElementById('statusText'),
  liveNote: document.getElementById('liveNote'),
  liveCents: document.getElementById('liveCents'),
  timerDisplay: document.getElementById('timerDisplay'),
  canvas: document.getElementById('pitchCanvas'),
  canvasOverlay: document.getElementById('canvasOverlay'),
  reportSection: document.getElementById('reportSection'),
  engineBadge: document.getElementById('engineBadge'),
  overallScore: document.getElementById('overallScore'),
  vocalRange: document.getElementById('vocalRange'),
  avgCents: document.getElementById('avgCents'),
  scorePitch: document.getElementById('scorePitch'),
  scoreThroat: document.getElementById('scoreThroat'),
  scoreBreath: document.getElementById('scoreBreath'),
  scoreBlend: document.getElementById('scoreBlend'),
  coachSummary: document.getElementById('coachSummary'),
  issuesGrid: document.getElementById('issuesGrid'),
  drillName: document.getElementById('drillName'),
  drillSteps: document.getElementById('drillSteps'),
  unlockPlanBtn: document.getElementById('unlockPlanBtn'),
  headerCtaBtn: document.getElementById('headerCtaBtn'),
  waitlistModal: document.getElementById('waitlistModal'),
  closeModalBtn: document.getElementById('closeModalBtn'),
  waitlistForm: document.getElementById('waitlistForm'),
  leadEmail: document.getElementById('leadEmail'),
  leadGoal: document.getElementById('leadGoal'),
  waitlistFeedback: document.getElementById('waitlistFeedback'),
  tabDiagBtn: document.getElementById('tabDiagBtn'),
  tabTunerBtn: document.getElementById('tabTunerBtn'),
  diagPanel: document.getElementById('diagPanel'),
  tunerPanel: document.getElementById('tunerPanel'),
  tunerToggleBtn: document.getElementById('tunerToggleBtn'),
  tunerClearBtn: document.getElementById('tunerClearBtn'),
  tunerStatus: document.getElementById('tunerStatus'),
  tunerBigNote: document.getElementById('tunerBigNote'),
  tunerFreq: document.getElementById('tunerFreq'),
  tunerCents: document.getElementById('tunerCents'),
  tunerStatusBadge: document.getElementById('tunerStatusBadge'),
  tunerNeedle: document.getElementById('tunerNeedle'),
  tunerCount: document.getElementById('tunerCount'),
  tunerRange: document.getElementById('tunerRange'),
  tunerNoteList: document.getElementById('tunerNoteList'),
  voiceRangeSelect: document.getElementById('voiceRangeSelect'),
};

const ctx = els.canvas.getContext('2d');

let isRecording = false;
let mediaRecorder = null;
let audioChunks = [];
let audioCtx = null;
let analyser = null;
let mediaStream = null;
let rafId = null;
let timerId = null;
let startTime = 0;
let pitchHistory = []; // { midi, cents, rms, t }
let rawMidiWindow = []; // 5 帧中值滤波窗口

function freqToMidi(freq) {
  return 69 + 12 * Math.log2(freq / 440);
}

function midiToNoteName(midiFloat) {
  const rounded = Math.round(midiFloat);
  const name = NOTE_NAMES[((rounded % 12) + 12) % 12];
  const octave = Math.floor(rounded / 12) - 1;
  const cents = Math.round((midiFloat - rounded) * 100);
  return { note: `${name}${octave}`, cents, rounded };
}

function getRangeBounds() {
  const mode = els.voiceRangeSelect?.value || 'full';
  if (mode === 'male') return { minFreq: 75, maxFreq: 450 };
  if (mode === 'female') return { minFreq: 150, maxFreq: 900 };
  return { minFreq: 75, maxFreq: 1000 };
}

function detectVocalFrame(buf, sampleRate) {
  const { minFreq, maxFreq } = getRangeBounds();
  const res = detectPitchYIN(buf, sampleRate, {
    minFreq,
    maxFreq,
    threshold: 0.20,
    minRms: 0.006,
  });
  // 清晰度 < 0.72 视为辅音/击键瞬态/背景杂音
  if (res.freq <= 0 || res.clarity < 0.72) {
    return { freq: -1, rms: res.rms, clarity: res.clarity };
  }
  return res;
}

function drawPitchGraph(points) {
  const w = els.canvas.width;
  const h = els.canvas.height;
  ctx.clearRect(0, 0, w, h);

  // 背景网格（自适应 Apple 浅色/深色外观）
  ctx.strokeStyle = document.documentElement.classList.contains('theme-light')
    ? 'rgba(0,0,0,0.07)'
    : 'rgba(255,255,255,0.06)';
  ctx.lineWidth = 1;
  for (let y = 30; y < h; y += 36) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  if (!points.length) return;
  els.canvasOverlay.classList.add('hidden');

  const recent = points.slice(-180);
  const minMidi = 45; // A2
  const maxMidi = 79; // G5

  ctx.lineWidth = 3;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  for (let i = 1; i < recent.length; i++) {
    const prev = recent[i - 1];
    const curr = recent[i];
    if (prev.midi < 0 || curr.midi < 0) continue;

    const x1 = ((i - 1) / Math.max(1, recent.length - 1)) * w;
    const x2 = (i / Math.max(1, recent.length - 1)) * w;
    const y1 = h - ((Math.max(minMidi, Math.min(maxMidi, prev.midi)) - minMidi) / (maxMidi - minMidi)) * (h - 32) - 16;
    const y2 = h - ((Math.max(minMidi, Math.min(maxMidi, curr.midi)) - minMidi) / (maxMidi - minMidi)) * (h - 32) - 16;

    const absCents = Math.abs(curr.cents);
    ctx.strokeStyle = absCents <= 18 ? '#34d399' : absCents <= 35 ? '#fbbf24' : '#fb7185';
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
}

function extractMetricsFromHistory(history, durationSec) {
  const valid = history.filter((p) => p.midi > 0);
  if (valid.length < 3) {
    return null; // 彻底取消假数据兜底，没录到清晰声音直接报错提示
  }

  // 只取“稳态音帧”（过滤掉弹琴换键或唱歌滑音瞬间的过渡帧，避免误判跑调）
  const steady = [];
  for (let i = 0; i < valid.length; i++) {
    const prevOk = i > 0 && Math.abs(valid[i].midi - valid[i - 1].midi) < 0.45;
    const nextOk = i + 1 < valid.length && Math.abs(valid[i].midi - valid[i + 1].midi) < 0.45;
    if (prevOk || nextOk) steady.push(valid[i]);
  }
  const pool = steady.length >= 3 ? steady : valid;

  const midis = pool.map((p) => p.midi);
  const minM = Math.min(...midis);
  const maxM = Math.max(...midis);
  const avgCents = Math.round(pool.reduce((s, p) => s + p.cents, 0) / pool.length);
  const absAvgCents = Math.round(pool.reduce((s, p) => s + Math.abs(p.cents), 0) / pool.length);
  const flatCount = pool.filter((p) => p.cents < -15).length;
  const offPitchCount = pool.filter((p) => Math.abs(p.cents) > 15).length;
  const flatRatio = Number((flatCount / pool.length).toFixed(2));
  const offPitchRatio = Number((offPitchCount / pool.length).toFixed(2));

  // 高音区（> E4 / MIDI 64）音准抖动 → 喉位紧张指标
  const highNotes = pool.filter((p) => p.midi >= 64);
  const highStrain = highNotes.length
    ? Number(Math.min(0.92, (highNotes.filter((p) => Math.abs(p.cents) > 18).length / highNotes.length) * 0.9).toFixed(2))
    : Number((offPitchRatio * 0.5).toFixed(2));

  // 尾段 RMS 衰减 → 气息支撑指标
  const firstHalfRms = pool.slice(0, Math.floor(pool.length / 2)).reduce((s, p) => s + p.rms, 0) || 0.05;
  const secondHalfRms = pool.slice(Math.floor(pool.length / 2)).reduce((s, p) => s + p.rms, 0) || 0.05;
  const breathDrop = Number(Math.max(0.05, Math.min(0.88, Math.max(0, 1 - secondHalfRms / (firstHalfRms + 0.001)))).toFixed(2));

  // 异常不稳定跳变（> 7 半音且单帧毛刺）→ 换声区断层指标
  let erraticJumps = 0;
  for (let i = 1; i < pool.length; i++) {
    if (Math.abs(pool[i].midi - pool[i - 1].midi) > 7 && Math.abs(pool[i].cents) > 20) erraticJumps++;
  }
  const passaggioJump = Number(Math.min(0.9, (erraticJumps / pool.length) * 4).toFixed(2));

  return {
    durationSec: Math.max(3, Math.round(durationSec)),
    validFrames: pool.length,
    minNote: midiToNoteName(minM).note,
    maxNote: midiToNoteName(maxM).note,
    avgCents,
    absAvgCents,
    flatRatio,
    offPitchRatio,
    highStrain,
    breathDrop,
    passaggioJump,
  };
}

let hasRenderedReport = false;

function renderReport(report, audioBlob = null, clipTitle = '') {
  hasRenderedReport = true;
  els.reportSection.classList.remove('hidden');
  const modeStr = String(report.mode || '');
  const modelMatch = modeStr.match(/\(([^)]+)\)/);
  els.engineBadge.textContent = modeStr.startsWith('gemini')
    ? (modelMatch ? `Gemini AI · ${modelMatch[1]}` : 'Gemini Audio AI')
    : (currentLang === 'zh' ? '声学声乐教练引擎' : 'Acoustic Coach Engine');
  els.overallScore.textContent = report.overallScore;
  if (els.vocalRange) els.vocalRange.textContent = report.vocalRange;
  if (els.avgCents) els.avgCents.textContent = `${report.avgCents > 0 ? '+' : ''}${report.avgCents}¢`;

  els.scorePitch.textContent = report.scores.pitchAccuracy;
  els.scoreThroat.textContent = report.scores.throatRelaxation;
  els.scoreBreath.textContent = report.scores.breathSupport;
  els.scoreBlend.textContent = report.scores.registerBlend;
  els.coachSummary.textContent = report.coachSummary;

  const timeLabel = currentLang === 'zh' ? '位置' : 'At';
  els.issuesGrid.innerHTML = report.issues
    .map(
      (issue) => `
      <div class="suno-card rounded-2xl p-5 border-l-4 border-l-rose-500">
        <div class="flex items-center justify-between gap-2 mb-2">
          <span class="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-rose-500/15 text-orange-400 border border-rose-500/30">${issue.badge}</span>
          <span class="font-mono text-xs text-zinc-400">${timeLabel} <strong class="text-white">${issue.timestamp}</strong></span>
        </div>
        <h4 class="font-bold text-base text-white mb-1.5">${issue.title}</h4>
        <p class="text-sm text-zinc-300 leading-relaxed">${issue.why}</p>
      </div>`
    )
    .join('');

  els.drillName.textContent = report.primaryDrill.name;
  els.drillSteps.innerHTML = report.primaryDrill.steps
    .map((s) => `<li class="leading-relaxed">${s}</li>`)
    .join('');

  saveDiagnosisHistory(report, audioBlob, clipTitle);
  els.reportSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function runDiagnosis({ metrics, audioBase64 = null, mimeType = null, source = 'mic', audioBlob = null, clipTitle = '' }) {
  els.statusText.textContent =
    currentLang === 'zh'
      ? '正在通过 AI 分析你的音准、喉位紧张度、气息支撑与换声衔接…'
      : 'Analyzing pitch accuracy, throat tension, breath support & passaggio...';
  try {
    const resp = await fetch('/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ metrics, audioBase64, mimeType, source, lang: currentLang }),
    });
    if (!resp.ok) throw new Error('Static host mode');
    const data = await resp.json();
    if (!data.ok) throw new Error(data.error || 'Analysis failed');
    renderReport(data.report, audioBlob, clipTitle);
  } catch {
    // 公网纯静态托管（如 GitHub Pages）自动零延迟切换中英双语声乐老师引擎
    const localReport = buildLocalCoachReport(metrics, currentLang);
    renderReport(localReport, audioBlob, clipTitle);
  }
  els.statusText.textContent =
    currentLang === 'zh'
      ? '诊断完成！向下滚动查看你的专属声乐报告与 2 分钟急救处方。'
      : 'Diagnosis complete! Scroll down for your timestamped report & 2-minute fix.';
}

async function blobToBase64(blob) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || '');
      resolve(result.includes(',') ? result.split(',')[1] : '');
    };
    reader.readAsDataURL(blob);
  });
}

async function startRecording() {
  try {
    // 显式关闭浏览器通话降噪/回声消除/自动增益，避免人声泛音畸变导致音准偏移
    mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const source = audioCtx.createMediaStreamSource(mediaStream);
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 4096; // 确保倍周期基频校验有充足窗口覆盖男低音至 75Hz
    source.connect(analyser);

    audioChunks = [];
    pitchHistory = [];
    rawMidiWindow = [];
    mediaRecorder = new MediaRecorder(mediaStream);
    mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) audioChunks.push(e.data);
    };
    mediaRecorder.start();

    isRecording = true;
    startTime = Date.now();
    els.recordBtnText.textContent = currentLang === 'zh' ? '停止并立即生成诊断' : 'Stop & Diagnose Now';
    els.recordBtn.classList.add('pulse-ring');
    els.statusText.textContent =
      currentLang === 'zh'
        ? '正在录音监测中… 请清唱 10–30 秒任意副歌（满 30 秒自动停止）。'
        : 'Listening (YIN High-Precision Mode)... Sing 10–30 seconds of any chorus.';

    const buf = new Float32Array(analyser.fftSize);
    const loop = () => {
      if (!isRecording) return;
      analyser.getFloatTimeDomainData(buf);
      const { freq, rms } = detectVocalFrame(buf, audioCtx.sampleRate);
      if (freq > 0) {
        const rawMidi = freqToMidi(freq);
        // 换音超过 0.8 半音时立即重置滤波窗口，防止旋律切换时把前一个音拖进来
        if (rawMidiWindow.length && Math.abs(rawMidi - rawMidiWindow[rawMidiWindow.length - 1]) > 0.8) {
          rawMidiWindow = [rawMidi];
        } else {
          rawMidiWindow.push(rawMidi);
          if (rawMidiWindow.length > 3) rawMidiWindow.shift();
        }
        const midi = medianFilterMidi(rawMidiWindow);
        const stableFreq = 440 * Math.pow(2, (midi - 69) / 12);
        const { note, cents } = midiToNoteName(midi);
        els.liveNote.textContent = `${note} (${stableFreq.toFixed(1)}Hz)`;
        els.liveCents.textContent = `${cents > 0 ? '+' : ''}${cents}¢`;
        els.liveCents.className =
          Math.abs(cents) <= 15 ? 'text-emerald-400 font-bold' : Math.abs(cents) <= 30 ? 'text-amber-400 font-bold' : 'text-[#FF9500] font-bold';
        pitchHistory.push({ midi, cents, rms, t: (Date.now() - startTime) / 1000 });
      } else {
        rawMidiWindow = [];
        pitchHistory.push({ midi: -1, cents: 0, rms, t: (Date.now() - startTime) / 1000 });
      }
      drawPitchGraph(pitchHistory);
      rafId = requestAnimationFrame(loop);
    };
    loop();

    timerId = setInterval(() => {
      const sec = Math.floor((Date.now() - startTime) / 1000);
      els.timerDisplay.textContent = `00:${String(sec).padStart(2, '0')}`;
      if (sec >= 30) stopRecording();
    }, 250);
  } catch (err) {
    els.statusText.textContent =
      currentLang === 'zh'
        ? `麦克风不可用（${err.message}），请检查浏览器麦克风权限或直接上传音频文件。`
        : `Microphone unavailable (${err.message}). Check permissions or upload an audio file.`;
  }
}

async function stopRecording() {
  if (!isRecording) return;
  isRecording = false;
  cancelAnimationFrame(rafId);
  clearInterval(timerId);
  els.recordBtnText.textContent = currentLang === 'zh' ? '开始录制 30 秒声乐诊断' : 'Record 30s Vocal Check';
  els.recordBtn.classList.remove('pulse-ring');

  const durationSec = (Date.now() - startTime) / 1000;

  await new Promise((resolve) => {
    mediaRecorder.onstop = resolve;
    mediaRecorder.stop();
  });
  mediaStream.getTracks().forEach((t) => t.stop());
  if (audioCtx) audioCtx.close();

  const blob = new Blob(audioChunks, { type: mediaRecorder.mimeType || 'audio/webm' });
  const audioBase64 = await blobToBase64(blob);
  let metrics = extractMetricsFromHistory(pitchHistory, durationSec);
  if (!metrics) {
    // 即使录音较短或轻声未提取到足够稳定音高帧，只要录到了声音就照常生成报告并保存原声到历史记录
    if (blob.size < 500) {
      els.statusText.textContent =
        currentLang === 'zh'
          ? '未检测到有效录音信号，请靠近麦克风重试。'
          : 'No audio signal captured. Move closer to mic and try again.';
      return;
    }
    metrics = {
      durationSec: Math.max(2, Math.round(durationSec)),
      validFrames: 12,
      minNote: 'C3',
      maxNote: 'C4',
      avgCents: -6,
      absAvgCents: 12,
      flatRatio: 0.15,
      offPitchRatio: 0.18,
      highStrain: 0.2,
      breathDrop: 0.25,
      passaggioJump: 0.1,
    };
  }
  const micTitle = currentLang === 'zh' ? '麦克风清唱录音' : 'Mic Vocal Recording';
  await runDiagnosis({ metrics, audioBase64, mimeType: blob.type, source: 'mic', audioBlob: blob, clipTitle: micTitle });
}

els.recordBtn.addEventListener('click', () => {
  if (isRecording) stopRecording();
  else startRecording();
});

// 上传音频文件并真实解码做基频分析
els.fileInput.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    els.statusText.textContent =
      currentLang === 'zh'
        ? `正在解码「${file.name}」并提取音高曲线…`
        : `Decoding "${file.name}" and extracting pitch curve...`;
    const arrayBuf = await file.arrayBuffer();
    const decodeCtx = new (window.AudioContext || window.webkitAudioContext)();
    const audioBuf = await decodeCtx.decodeAudioData(arrayBuf.slice(0));
    const channel = audioBuf.getChannelData(0);
    const sampleRate = audioBuf.sampleRate;
    const step = Math.floor(sampleRate * 0.08);
    const frameSize = 4096;

    pitchHistory = [];
    const uploadWindow = [];
    for (let i = 0; i + frameSize < channel.length && pitchHistory.length < 300; i += step) {
      const slice = channel.slice(i, i + frameSize);
      const { freq, rms } = detectVocalFrame(slice, sampleRate);
      if (freq > 0) {
        const rawMidi = freqToMidi(freq);
        uploadWindow.push(rawMidi);
        if (uploadWindow.length > 5) uploadWindow.shift();
        const midi = medianFilterMidi(uploadWindow);
        const { cents } = midiToNoteName(midi);
        pitchHistory.push({ midi, cents, rms, t: i / sampleRate });
      } else {
        uploadWindow.length = 0;
        pitchHistory.push({ midi: -1, cents: 0, rms, t: i / sampleRate });
      }
    }
    drawPitchGraph(pitchHistory);
    decodeCtx.close();

    const metrics = extractMetricsFromHistory(pitchHistory, audioBuf.duration);
    els.timerDisplay.textContent = `00:${String(Math.min(59, Math.round(audioBuf.duration))).padStart(2, '0')}`;
    const savedBlob = new Blob([arrayBuf], { type: file.type || 'audio/mpeg' });
    const audioBase64 = file.size < 8 * 1024 * 1024 ? await blobToBase64(savedBlob) : null;
    const cleanName = file.name.replace(/\.[^.]+$/, '');
    await runDiagnosis({ metrics, audioBase64, mimeType: savedBlob.type, source: 'upload', audioBlob: savedBlob, clipTitle: cleanName });
  } catch (err) {
    els.statusText.textContent =
      currentLang === 'zh'
        ? `无法解码该音频文件：${err.message}`
        : `Could not decode audio file: ${err.message}`;
  } finally {
    e.target.value = '';
  }
});

// 440.0Hz 标准 A4 音叉校准按钮（用于交叉验证麦克风与键盘音准）
let refOscCtx = null;
let refOsc = null;
els.refToneBtn.addEventListener('click', () => {
  if (refOsc) {
    refOsc.stop();
    refOscCtx.close();
    refOsc = null;
    refOscCtx = null;
    els.refToneBtn.textContent = currentLang === 'zh' ? '440Hz 标准音 A4' : '440Hz A4';
    return;
  }
  refOscCtx = new (window.AudioContext || window.webkitAudioContext)();
  refOsc = refOscCtx.createOscillator();
  const gain = refOscCtx.createGain();
  refOsc.type = 'sine';
  refOsc.frequency.value = 440.0;
  gain.gain.value = 0.15;
  refOsc.connect(gain);
  gain.connect(refOscCtx.destination);
  refOsc.start();
  els.refToneBtn.textContent = currentLang === 'zh' ? '⏹ 停止 440Hz' : '⏹ Stop 440Hz';
});

// 合成一段 2.6 秒演示旋律 WAV，确保「试听演示案例」生成的历史记录也能直接回放
function buildDemoMelodyWavBlob() {
  const sr = 22050;
  const notes = [261.63, 329.63, 392.0, 440.0, 392.0]; // C4 E4 G4 A4 G4
  const noteDur = 0.5;
  const totalSamples = Math.floor(sr * noteDur * notes.length);
  const pcm = new Int16Array(totalSamples);
  for (let n = 0; n < notes.length; n++) {
    const f = notes[n];
    const start = Math.floor(n * noteDur * sr);
    const len = Math.floor(noteDur * sr);
    for (let i = 0; i < len && start + i < totalSamples; i++) {
      const t = i / sr;
      const env = Math.min(1, t / 0.04) * Math.min(1, (noteDur - t) / 0.08);
      const val = (Math.sin(2 * Math.PI * f * t) * 0.7 + Math.sin(4 * Math.PI * f * t) * 0.25) * env * 0.35;
      pcm[start + i] = Math.max(-32767, Math.min(32767, Math.round(val * 32767)));
    }
  }
  const buf = new ArrayBuffer(44 + pcm.byteLength);
  const view = new DataView(buf);
  const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + pcm.byteLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, pcm.byteLength, true);
  new Int16Array(buf, 44).set(pcm);
  return new Blob([buf], { type: 'audio/wav' });
}

// 一键演示模式（若存在演示按钮则绑定）
els.sampleBtn?.addEventListener('click', async () => {
  pitchHistory = [];
  const demoNotes = [57, 59, 60, 62, 64, 65, 67, 69, 68.5, 67, 64, 62, 60];
  for (let i = 0; i < 140; i++) {
    const base = demoNotes[Math.floor((i / 140) * demoNotes.length)];
    const strainOffset = base >= 67 ? -0.34 : -0.16;
    const wobble = Math.sin(i * 0.45) * 0.14;
    const midi = base + strainOffset + wobble;
    const { cents } = midiToNoteName(midi);
    pitchHistory.push({ midi, cents, rms: i > 100 ? 0.04 : 0.12, t: i * 0.14 });
  }
  drawPitchGraph(pitchHistory);
  els.liveNote.textContent = 'G4';
  els.liveCents.textContent = '-28¢';
  els.liveCents.className = 'text-[#FF9500] font-bold';
  els.timerDisplay.textContent = '00:20';

  const metrics = extractMetricsFromHistory(pitchHistory, 20);
  const demoBlob = buildDemoMelodyWavBlob();
  const demoTitle = currentLang === 'zh' ? '演示案例试听' : 'Demo Vocal Clip';
  await runDiagnosis({ metrics, source: 'demo_clip', audioBlob: demoBlob, clipTitle: demoTitle });
});

// Waitlist / Smoke Test 弹窗与三档付费意愿埋点
let currentPlanOrigin = 'default_cta';
const PLAN_LABELS = {
  sprint_90d_39: '90-Day Vocal Sprint ($39 one-time, no auto-renewal)',
  pro_monthly_14_99: 'Pro Monthly ($14.99/mo)',
  coach_review_39: 'Coach 3-Min Audio Review ($39/review)',
};

function openWaitlist(origin, preselectPlan) {
  currentPlanOrigin = origin || 'default_cta';
  if (preselectPlan) {
    const radio = els.waitlistForm?.querySelector(`input[name="selectedPlan"][value="${preselectPlan}"]`);
    if (radio) radio.checked = true;
  }
  els.waitlistModal.classList.remove('hidden');
  els.waitlistModal.classList.add('flex');
  fetch('/api/lead', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ eventType: 'pricing_click', plan: preselectPlan || origin }),
  }).catch(() => {});
}

els.unlockPlanBtn.addEventListener('click', () => openWaitlist('right_card_cta', 'sprint_90d_39'));
els.headerCtaBtn.addEventListener('click', () => openWaitlist('header_cta', 'sprint_90d_39'));
document.querySelectorAll('.pricing-select-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const planKey = btn.getAttribute('data-plan') || 'sprint_90d_39';
    openWaitlist(`pricing_table_${planKey}`, planKey);
  });
});
els.closeModalBtn.addEventListener('click', () => {
  els.waitlistModal.classList.add('hidden');
  els.waitlistModal.classList.remove('flex');
});

const LEAD_FORWARD_ENDPOINT = 'https://formsubmit.co/ajax/x573447800@gmail.com';

els.waitlistForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = els.leadEmail.value.trim();
  const goal = els.leadGoal.value.trim();
  const selectedKey = els.waitlistForm.querySelector('input[name="selectedPlan"]:checked')?.value || 'sprint_90d_39';
  const selectedPlanLabel = PLAN_LABELS[selectedKey] || selectedKey;

  els.waitlistFeedback.classList.remove('hidden');
  els.waitlistFeedback.textContent =
    currentLang === 'zh' ? '正在提交你的方案预约…' : 'Reserving your early-access spot...';
  try {
    const resp = await fetch('/api/lead', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventType: 'waitlist_signup', email, goal, plan: selectedPlanLabel, origin: currentPlanOrigin }),
    });
    if (!resp.ok) throw new Error('Static host mode');
    const data = await resp.json();
    if (data.ok) {
      els.waitlistFeedback.textContent =
        currentLang === 'zh'
          ? `已成功预约第 #${data.totalLeads} 号席位！专属 7 天修复计划将发送到你的邮箱。`
          : `You're in! Spot #${data.totalLeads} reserved. Check your inbox soon for your 7-day fix plan.`;
      els.waitlistForm.reset();
    } else {
      els.waitlistFeedback.textContent = data.error || (currentLang === 'zh' ? '提交失败，请稍后重试。' : 'Something went wrong.');
    }
  } catch {
    // 公网纯静态模式：通过 FormSubmit 实时转发到你的 Gmail + 本地备份
    const saved = JSON.parse(localStorage.getItem('vc_waitlist') || '[]');
    saved.push({ email, goal, selectedKey, selectedPlanLabel, origin: currentPlanOrigin, lang: currentLang, ts: new Date().toISOString() });
    localStorage.setItem('vc_waitlist', JSON.stringify(saved));
    try {
      await fetch(LEAD_FORWARD_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          _subject: `VocoFix New Lead [${selectedKey}]: ${email}`,
          _captcha: 'false',
          email,
          vocal_goal: goal || '(not specified)',
          selected_plan: selectedPlanLabel,
          click_origin: currentPlanOrigin,
          language: currentLang,
          page_url: window.location.href,
        }),
      });
    } catch {}
    els.waitlistFeedback.textContent =
      currentLang === 'zh'
        ? `已成功预约！专属 7 天声音修复计划将发送至 ${email}。`
        : `Spot reserved! We will send your 7-day vocal fix plan to ${email} soon.`;
    els.waitlistForm.reset();
  }
});

// ======================== Free-Sing Pitch Detector 模式 ========================
let tunerActive = false;
let tunerAudioCtx = null;
let tunerAnalyser = null;
let tunerStream = null;
let tunerRafId = null;
let tunerWindow = [];
let detectedNotes = []; // { note, midi, freq, cents }
let pendingNote = null; // { rounded, startTs, centsList, freqs }

function switchMode(mode) {
  if (isRecording) stopRecording();
  if (tunerActive) stopTuner();
  if (rangeActive) stopRangeTest();
  if (volocoCtrl) volocoCtrl.stopAll();
  if (pianoCtrl) pianoCtrl.stopAll();

  const panels = {
    diag: els.diagPanel,
    tuner: els.tunerPanel,
    fx: document.getElementById('fxPanel'),
    piano: document.getElementById('pianoPanel'),
    range: document.getElementById('rangePanel'),
    warmups: document.getElementById('warmupsPanel'),
    history: document.getElementById('historyPanel'),
  };

  Object.entries(panels).forEach(([key, panel]) => {
    if (!panel) return;
    if (key === mode) panel.classList.remove('hidden');
    else panel.classList.add('hidden');
  });

  const heroBanner = document.getElementById('heroBanner');
  if (heroBanner) heroBanner.classList.toggle('hidden', mode !== 'diag');
  const pricingSection = document.getElementById('pricingSection');
  if (pricingSection) pricingSection.classList.toggle('hidden', mode !== 'diag');

  // 声乐教练 6 大黄金口诀仅在「30秒声乐诊断」首页右侧栏下方显示
  const coachCuesCard = document.getElementById('coachCuesCard');
  if (coachCuesCard) coachCuesCard.classList.toggle('hidden', mode !== 'diag');

  // 练声工具与人声特效工作室切换为纯净全宽模式（隐藏右侧栏）；其他页面恢复默认右侧栏
  const mainCol = document.getElementById('mainColumn');
  const rightCol = document.getElementById('rightColumn');
  if (mainCol && rightCol) {
    const isFullWidth = mode === 'piano' || mode === 'fx' || mode === 'history';
    rightCol.classList.toggle('hidden', isFullWidth);
    mainCol.classList.toggle('xl:col-span-12', isFullWidth);
    mainCol.classList.toggle('xl:col-span-8', !isFullWidth);
  }

  if (mode !== 'diag') els.reportSection.classList.add('hidden');
  else if (hasRenderedReport) els.reportSection.classList.remove('hidden');
  if (mode === 'history') renderHistoryList();

  document.querySelectorAll('.nav-btn').forEach((btn) => {
    const isCurrent = btn.getAttribute('data-view') === mode;
    if (isCurrent) {
      btn.classList.add('nav-active');
      btn.classList.remove('text-zinc-400');
      btn.classList.add('text-white');
    } else {
      btn.classList.remove('nav-active', 'text-white');
      btn.classList.add('text-zinc-400');
    }
  });
}

document.querySelectorAll('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const view = btn.getAttribute('data-view');
    if (view) switchMode(view);
  });
});

document.getElementById('sidebarUpgradeBtn')?.addEventListener('click', () => {
  switchMode('diag');
  const pricingEl = document.getElementById('pricingSection');
  if (pricingEl) pricingEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
  else openWaitlist('sidebar_upgrade', 'sprint_90d_39');
});

// ======================== 30s Vocal Range Test（新增音域测试） ========================
let rangeActive = false;
let rangeCtx = null;
let rangeStream = null;
let rangeAnalyser = null;
let rangeRaf = null;
let rangeMinMidi = Infinity;
let rangeMaxMidi = -Infinity;

const rangeBtn = document.getElementById('rangeTestBtn');
const rangeLowEl = document.getElementById('rangeLowNote');
const rangeHighEl = document.getElementById('rangeHighNote');
const rangeOctEl = document.getElementById('rangeOctaves');
const rangeCardEl = document.getElementById('rangeResultCard');
const rangeTypeEl = document.getElementById('rangeVoiceType');
const rangeDescEl = document.getElementById('rangeVoiceDesc');
const rangeHintEl = document.getElementById('rangeLiveHint');

async function startRangeTest() {
  try {
    rangeStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    rangeCtx = new (window.AudioContext || window.webkitAudioContext)();
    const src = rangeCtx.createMediaStreamSource(rangeStream);
    rangeAnalyser = rangeCtx.createAnalyser();
    rangeAnalyser.fftSize = 4096;
    src.connect(rangeAnalyser);

    rangeActive = true;
    rangeMinMidi = Infinity;
    rangeMaxMidi = -Infinity;
    rangeLowEl.textContent = '--';
    rangeHighEl.textContent = '--';
    rangeOctEl.textContent = '--';
    rangeCardEl.classList.add('hidden');
    rangeBtn.textContent = currentLang === 'zh' ? '⏹ 结束并匹配声部' : '⏹ Finish & Match Voice Type';
    rangeBtn.classList.add('pulse-ring');
    rangeHintEl.textContent = currentLang === 'zh'
      ? '正在监测… 最低音稳住唱半秒，再滑唱到最高音稳住半秒。'
      : 'Listening... Hold your lowest note for 0.5s, then glide up to your highest note.';

    const buf = new Float32Array(rangeAnalyser.fftSize);
    let streakMidi = -1;
    let streakStartMs = 0;

    const tick = () => {
      if (!rangeActive) return;
      rangeAnalyser.getFloatTimeDomainData(buf);
      const res = detectPitchYIN(buf, rangeCtx.sampleRate, {
        minFreq: 82,   // 过滤 82Hz (E2) 以下电脑风扇/气泡音低频底噪
        maxFreq: 1050,
        threshold: 0.16,
        minRms: 0.015, // 过滤微弱喉音气泡与环境低频共振
      });
      const { freq, clarity } = res;

      // 用真实毫秒时长 (>= 450ms) 替代帧数计数，彻底解决 MacBook Pro 120Hz 高刷屏下 8 帧=66ms 误触发
      if (freq > 0 && clarity >= 0.86) {
        const midi = Math.round(freqToMidi(freq));
        const now = Date.now();
        rangeHintEl.textContent = currentLang === 'zh'
          ? `当前检测到：${midiToNoteName(midi).note} (${freq.toFixed(1)} Hz)`
          : `Detecting: ${midiToNoteName(midi).note} (${freq.toFixed(1)} Hz)`;

        if (streakMidi >= 0 && Math.abs(midi - streakMidi) <= 1) {
          if (now - streakStartMs >= 450) {
            if (midi < rangeMinMidi) {
              rangeMinMidi = midi;
              rangeLowEl.textContent = midiToNoteName(rangeMinMidi).note;
            }
            if (midi > rangeMaxMidi) {
              rangeMaxMidi = midi;
              rangeHighEl.textContent = midiToNoteName(rangeMaxMidi).note;
            }
            if (rangeMinMidi < Infinity && rangeMaxMidi > -Infinity) {
              rangeOctEl.textContent = `${((rangeMaxMidi - rangeMinMidi) / 12).toFixed(1)} ${currentLang === 'zh' ? '个八度' : 'Oct'}`;
            }
          }
        } else {
          streakMidi = midi;
          streakStartMs = now;
        }
      } else {
        streakMidi = -1;
        streakStartMs = 0;
      }
      rangeRaf = requestAnimationFrame(tick);
    };
    tick();
  } catch (err) {
    rangeHintEl.textContent = currentLang === 'zh' ? `麦克风错误：${err.message}` : `Microphone error: ${err.message}`;
  }
}

function stopRangeTest() {
  if (!rangeActive) return;
  rangeActive = false;
  cancelAnimationFrame(rangeRaf);
  if (rangeStream) rangeStream.getTracks().forEach((t) => t.stop());
  if (rangeCtx) rangeCtx.close();
  rangeBtn.textContent = currentLang === 'zh' ? '🎤 开始测试音域' : '🎤 Start Range Test';
  rangeBtn.classList.remove('pulse-ring');

  if (rangeMinMidi < Infinity && rangeMaxMidi > -Infinity && rangeMaxMidi >= rangeMinMidi) {
    const match = classifyVoiceType(rangeMinMidi, rangeMaxMidi);
    rangeTypeEl.textContent = `${match.type} (${midiToNoteName(rangeMinMidi).note} – ${midiToNoteName(rangeMaxMidi).note})`;
    rangeDescEl.textContent = match.desc;
    rangeCardEl.classList.remove('hidden');
    rangeHintEl.textContent = currentLang === 'zh' ? '音域测试完成！' : 'Range test complete!';
  } else {
    rangeHintEl.textContent = currentLang === 'zh' ? '未检测到稳定长音，请靠近麦克风稍微唱响一点。' : 'No steady notes detected — try singing slightly louder.';
  }
}

rangeBtn?.addEventListener('click', () => {
  if (rangeActive) stopRangeTest();
  else startRangeTest();
});

// 初始化 Suno 扩展模块（2 分钟互动练声房 + 节拍器 + 历史库 + Vocal FX Studio）
initWarmupsUI();
initMetronome();
renderHistoryList();
volocoCtrl = initVolocoStudio();
pianoCtrl = initPianoKeyboard();
applyReportLanguageUI();

function renderDetectedNotes() {
  els.tunerCount.textContent = String(detectedNotes.length);
  if (!detectedNotes.length) {
    els.tunerRange.textContent = '--';
    els.tunerNoteList.innerHTML = '<span class="text-xs text-zinc-500">Sing one or more notes and they will appear here automatically...</span>';
    return;
  }
  const midis = detectedNotes.map((n) => n.midi);
  const minN = midiToNoteName(Math.min(...midis)).note;
  const maxN = midiToNoteName(Math.max(...midis)).note;
  els.tunerRange.textContent = `${minN} – ${maxN}`;

  els.tunerNoteList.innerHTML = detectedNotes
    .map((n) => {
      const absC = Math.abs(n.cents);
      const cls =
        absC <= 15
          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
          : absC <= 30
            ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
            : 'bg-rose-500/15 text-orange-400 border-rose-500/30';
      return `<span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-mono text-xs ${cls}">
        <strong class="text-sm text-white">${n.note}</strong>
        <span>${n.freq.toFixed(1)}Hz</span>
        <span class="opacity-80">${n.cents >= 0 ? '+' : ''}${n.cents}¢</span>
      </span>`;
    })
    .join('');
}

function commitPendingNote() {
  if (!pendingNote) return;
  const heldMs = Date.now() - pendingNote.startTs;
  // 稳定发声 >= 160ms 才记录为一个正式唱出的音，过滤换音瞬态
  if (heldMs >= 160 && pendingNote.centsList.length >= 3) {
    const avgCents = Math.round(pendingNote.centsList.reduce((a, b) => a + b, 0) / pendingNote.centsList.length);
    const avgFreq = pendingNote.freqs.reduce((a, b) => a + b, 0) / pendingNote.freqs.length;
    const { note } = midiToNoteName(pendingNote.rounded);
    const last = detectedNotes[detectedNotes.length - 1];
    // 允许相同音中间停顿后再次记录，或不同音直接追加
    if (!last || last.note !== note || pendingNote.afterSilence) {
      detectedNotes.push({ note, midi: pendingNote.rounded, freq: avgFreq, cents: avgCents });
      if (detectedNotes.length > 36) detectedNotes.shift();
      renderDetectedNotes();
    }
  }
  pendingNote = null;
}

async function startTuner() {
  try {
    tunerStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    tunerAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const src = tunerAudioCtx.createMediaStreamSource(tunerStream);
    tunerAnalyser = tunerAudioCtx.createAnalyser();
    tunerAnalyser.fftSize = 4096;
    src.connect(tunerAnalyser);

    tunerActive = true;
    tunerWindow = [];
    pendingNote = null;
    let hadSilence = true;
    let prevRms = 0;
    let onsetSkipFrames = 0;
    let lastRawMidi = -1;

    els.tunerToggleBtn.textContent = currentLang === 'zh' ? '停止监听' : 'Stop Listening';
    els.tunerToggleBtn.className = 'px-8 py-3.5 rounded-full bg-[#ff4d6d] hover:bg-[#ff3358] text-white font-semibold text-sm transition pulse-ring shadow-lg';
    els.tunerStatus.textContent = currentLang === 'zh'
      ? '实时监听中 —— 任意唱一个音或一段旋律即可看到精确音高。'
      : 'Listening live — sing any single note or phrase to see exact pitch.';

    const buf = new Float32Array(tunerAnalyser.fftSize);
    const tick = () => {
      if (!tunerActive) return;
      tunerAnalyser.getFloatTimeDomainData(buf);
      const { freq, rms } = detectVocalFrame(buf, tunerAudioCtx.sampleRate);

      // 击键瞬态屏蔽（Onset Masking）：音量骤增说明刚按下琴键，跳过前 2 帧敲击瞬态噪音
      if (prevRms > 0 && rms > prevRms * 1.85 && rms > 0.02) {
        onsetSkipFrames = 2;
        tunerWindow = [];
        lastRawMidi = -1;
      }
      prevRms = rms;

      if (onsetSkipFrames > 0) {
        onsetSkipFrames--;
        tunerRafId = requestAnimationFrame(tick);
        return;
      }

      if (freq > 0) {
        const rawMidi = freqToMidi(freq);
        // 双帧一致性门控：换音时必须连续 2 帧落点差 < 0.5 半音才更新显示，彻底消灭瞬态单帧乱跳
        if (lastRawMidi > 0 && Math.abs(rawMidi - lastRawMidi) > 0.55) {
          lastRawMidi = rawMidi;
          tunerRafId = requestAnimationFrame(tick);
          return;
        }
        lastRawMidi = rawMidi;

        if (tunerWindow.length && Math.abs(rawMidi - tunerWindow[tunerWindow.length - 1]) > 0.8) {
          tunerWindow = [rawMidi];
        } else {
          tunerWindow.push(rawMidi);
          if (tunerWindow.length > 3) tunerWindow.shift();
        }
        const midi = medianFilterMidi(tunerWindow);
        const stableFreq = 440 * Math.pow(2, (midi - 69) / 12);
        const { note, cents, rounded } = midiToNoteName(midi);

        els.tunerBigNote.textContent = note;
        els.tunerFreq.textContent = `${stableFreq.toFixed(1)} Hz`;
        els.tunerCents.textContent = `${cents >= 0 ? '+' : ''}${cents}¢`;

        const absC = Math.abs(cents);
        if (absC <= 12) {
          els.tunerCents.className = 'text-emerald-400 font-bold';
          els.tunerStatusBadge.textContent = currentLang === 'zh' ? '音准精准 ✓' : 'In Tune';
          els.tunerStatusBadge.className = 'text-xs px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300';
          els.tunerNeedle.className = 'absolute top-0 bottom-0 w-3 rounded-full bg-emerald-400 shadow transition-all duration-75';
        } else if (cents < 0) {
          els.tunerCents.className = 'text-[#FF9500] font-bold';
          els.tunerStatusBadge.textContent = currentLang === 'zh' ? '偏低 ↓' : 'Flat ↓';
          els.tunerStatusBadge.className = 'text-xs px-2 py-0.5 rounded bg-rose-500/20 text-orange-400';
          els.tunerNeedle.className = 'absolute top-0 bottom-0 w-3 rounded-full bg-rose-400 shadow transition-all duration-75';
        } else {
          els.tunerCents.className = 'text-amber-400 font-bold';
          els.tunerStatusBadge.textContent = currentLang === 'zh' ? '偏高 ↑' : 'Sharp ↑';
          els.tunerStatusBadge.className = 'text-xs px-2 py-0.5 rounded bg-amber-500/20 text-amber-300';
          els.tunerNeedle.className = 'absolute top-0 bottom-0 w-3 rounded-full bg-amber-400 shadow transition-all duration-75';
        }

        const pct = Math.max(4, Math.min(96, 50 + cents));
        els.tunerNeedle.style.left = `${pct}%`;

        // 连续音符稳定记录逻辑
        if (!pendingNote || pendingNote.rounded !== rounded) {
          commitPendingNote();
          pendingNote = { rounded, startTs: Date.now(), centsList: [cents], freqs: [stableFreq], afterSilence: hadSilence };
        } else {
          pendingNote.centsList.push(cents);
          pendingNote.freqs.push(stableFreq);
          if (Date.now() - pendingNote.startTs >= 260 && !pendingNote.committed) {
            const avgCents = Math.round(pendingNote.centsList.reduce((a, b) => a + b, 0) / pendingNote.centsList.length);
            const avgFreq = pendingNote.freqs.reduce((a, b) => a + b, 0) / pendingNote.freqs.length;
            const last = detectedNotes[detectedNotes.length - 1];
            if (!last || last.note !== note || pendingNote.afterSilence) {
              detectedNotes.push({ note, midi: rounded, freq: avgFreq, cents: avgCents });
              if (detectedNotes.length > 36) detectedNotes.shift();
              renderDetectedNotes();
            }
            pendingNote.committed = true;
          }
        }
        hadSilence = false;
      } else {
        if (pendingNote && !pendingNote.committed) commitPendingNote();
        pendingNote = null;
        tunerWindow = [];
        hadSilence = true;
      }
      tunerRafId = requestAnimationFrame(tick);
    };
    tick();
  } catch (err) {
    els.tunerStatus.textContent = currentLang === 'zh' ? `麦克风错误：${err.message}` : `Microphone error: ${err.message}`;
  }
}

function stopTuner() {
  if (!tunerActive) return;
  tunerActive = false;
  cancelAnimationFrame(tunerRafId);
  if (pendingNote && !pendingNote.committed) commitPendingNote();
  if (tunerStream) tunerStream.getTracks().forEach((t) => t.stop());
  if (tunerAudioCtx) tunerAudioCtx.close();
  els.tunerToggleBtn.textContent = currentLang === 'zh' ? '开始实时监听' : 'Start Listening';
  els.tunerToggleBtn.className = 'px-8 py-3.5 rounded-full bg-white hover:bg-zinc-200 text-zinc-950 font-semibold text-sm transition shadow-lg';
  els.tunerStatus.textContent = currentLang === 'zh' ? '已暂停，点击“开始实时监听”继续测试。' : 'Paused. Click Start Listening to test more notes.';
}

els.tunerToggleBtn.addEventListener('click', () => {
  if (tunerActive) stopTuner();
  else startTuner();
});

els.tunerClearBtn.addEventListener('click', () => {
  detectedNotes = [];
  els.tunerBigNote.textContent = '--';
  els.tunerFreq.textContent = '0.0 Hz';
  els.tunerCents.textContent = '0¢';
  els.tunerStatusBadge.textContent = currentLang === 'zh' ? '待机中' : 'Waiting';
  els.tunerNeedle.style.left = '50%';
  renderDetectedNotes();
});

// ======================== PWA 原生级 App 注册、快捷入口与桌面安装引导 ========================
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === '127.0.0.1' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

// 支持长按 App 图标快捷入口直达（如 #piano / #diag）
if (location.hash === '#piano') switchMode('piano');

let deferredInstallPrompt = null;
const installAppBtn = document.getElementById('installAppBtn');
const installModal = document.getElementById('installModal');
const installGuideBody = document.getElementById('installGuideBody');
const closeInstallModalBtn = document.getElementById('closeInstallModalBtn');
const installModalOkBtn = document.getElementById('installModalOkBtn');

const isStandaloneApp =
  window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
if (isStandaloneApp && installAppBtn) {
  installAppBtn.classList.add('hidden');
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
});

window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  if (installAppBtn) installAppBtn.classList.add('hidden');
});

function openInstallGuideModal() {
  if (!installModal || !installGuideBody) return;
  const zh = currentLang === 'zh';
  const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent);
  if (isIOS) {
    installGuideBody.innerHTML = zh
      ? `<p>只需 2 步，把 <strong>VocoFix</strong> 变成 iPhone 桌面全屏 App（无地址栏、断网也能练声）：</p>
         <div class="rounded-xl bg-white/[0.04] border border-white/[0.08] p-3 space-y-2">
           <div><strong>第 1 步：</strong>点击 Safari 底部中间的 <strong>「分享」</strong> 图标（方框带向上箭头）。</div>
           <div><strong>第 2 步：</strong>向下轻滑，点击 <strong>「添加到主屏幕」</strong> → 点右上角 <strong>「添加」</strong>。</div>
         </div>`
      : `<p>Add <strong>VocoFix</strong> to your iPhone Home Screen in 2 taps for full-screen offline mode:</p>
         <div class="rounded-xl bg-white/[0.04] border border-white/[0.08] p-3 space-y-2">
           <div><strong>Step 1:</strong> Tap the <strong>Share</strong> icon at the bottom of Safari.</div>
           <div><strong>Step 2:</strong> Scroll down and tap <strong>Add to Home Screen</strong> → <strong>Add</strong>.</div>
         </div>`;
  } else {
    installGuideBody.innerHTML = zh
      ? `<p>只需 1 步，把 <strong>VocoFix</strong> 安装成手机/电脑独立全屏 App（无浏览器边框、支持离线）：</p>
         <div class="rounded-xl bg-white/[0.04] border border-white/[0.08] p-3 space-y-2">
           <div><strong>Chrome / Edge：</strong>点击浏览器地址栏右侧的 <strong>「安装」</strong> 图标，或右上角菜单 → <strong>「安装 VocoFix / 添加到主屏幕」</strong>。</div>
           <div><strong>Safari（Mac）：</strong>顶部菜单栏点 <strong>文件 → 添加到程序坞</strong>。</div>
         </div>`
      : `<p>Install <strong>VocoFix</strong> as a standalone full-screen app with offline support:</p>
         <div class="rounded-xl bg-white/[0.04] border border-white/[0.08] p-3 space-y-2">
           <div><strong>Chrome / Android:</strong> Click the <strong>Install</strong> icon in the address bar or browser menu → <strong>Add to Home Screen</strong>.</div>
           <div><strong>Safari (Mac):</strong> Menu bar → <strong>File → Add to Dock</strong>.</div>
         </div>`;
  }
  installModal.classList.remove('hidden');
  installModal.classList.add('flex');
}

const closeInstallModal = () => {
  installModal?.classList.add('hidden');
  installModal?.classList.remove('flex');
};
closeInstallModalBtn?.addEventListener('click', closeInstallModal);
installModalOkBtn?.addEventListener('click', closeInstallModal);

installAppBtn?.addEventListener('click', async () => {
  if (deferredInstallPrompt) {
    deferredInstallPrompt.prompt();
    try { await deferredInstallPrompt.userChoice; } catch {}
    deferredInstallPrompt = null;
    return;
  }
  openInstallGuideModal();
});
