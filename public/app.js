// VocoFix 2.0 — 声乐练习室核心交互引擎（丝绸声波 + HPS+YIN + 录音声学分析 + 61半音对照重算 + 5合1练声工具 + PWA）
import { detectPitchYIN, medianFilterMidi } from './yin-pitch.js?v=13';
import { buildLocalCoachReport, measureTake, scanRecording, centsFrom, noteName } from './coach-engine.js?v=98';
import {
  saveDiagnosisHistory,
  renderHistoryList,
  classifyVoiceType,
  initWarmupsUI,
  initMetronome,
} from './suno-features.js?v=98';
import { initVolocoStudio } from './voloco-studio.js?v=98';
import { initPianoKeyboard } from './piano-keyboard.js?v=98';
import { FULL_I18N } from './i18n.js?v=98';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const LEAD_FORWARD_ENDPOINT = 'https://formsubmit.co/ajax/x573447800@gmail.com';

let volocoCtrl = null;
let pianoCtrl = null;
let lastReport = null;
let lastMetrics = null;
let lastPitchHistory = [];
let lastAudioUrl = null;
let liveRmsLevel = 0.08;

// ======================== 语言 & 明暗主题 ========================
let currentLang = localStorage.getItem('vc_lang') || ((navigator.language || '').toLowerCase().startsWith('zh') ? 'zh' : 'en');
let currentTheme = localStorage.getItem('vc_theme') || 'dark';

function freqToMidi(freq) {
  return 69 + 12 * Math.log2(freq / 440);
}
function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}
function midiToNoteName(midiFloat) {
  const rounded = Math.round(midiFloat);
  const note = noteName(rounded);
  const cents = Math.round((midiFloat - rounded) * 100);
  return { note, cents, rounded };
}

function applyThemeUI() {
  const isLight = currentTheme === 'light';
  document.documentElement.classList.toggle('theme-light', isLight);
  document.documentElement.classList.toggle('dark', !isLight);
  const metaTheme = document.getElementById('metaThemeColor');
  if (metaTheme) metaTheme.setAttribute('content', isLight ? '#F5F7FA' : '#0C1017');
  document.getElementById('themeIconSun')?.classList.toggle('hidden', isLight);
  document.getElementById('themeIconMoon')?.classList.toggle('hidden', !isLight);
  if (lastPitchHistory.length && lastReport) drawReportDualChart(lastPitchHistory, lastReport.hotspots || []);
}
applyThemeUI();

document.getElementById('themeToggleBtn')?.addEventListener('click', () => {
  currentTheme = currentTheme === 'light' ? 'dark' : 'light';
  localStorage.setItem('vc_theme', currentTheme);
  applyThemeUI();
});

// ======================== 61 半音对照音下拉框 ========================
const goalSelect = document.getElementById('goalNoteSelect');
const playGoalBtn = document.getElementById('playGoalBtn');

function populateGoalSelect() {
  if (!goalSelect) return;
  const prev = goalSelect.value || 'auto';
  const zh = currentLang === 'zh';
  const opts = [`<option value="auto">${zh ? '旋律 · 就近比对' : 'Melody · Nearest Note'}</option>`];
  for (let m = 36; m <= 96; m++) {
    const label = midiToNoteName(m).note;
    const hz = midiToFreq(m).toFixed(2);
    opts.push(`<option value="${m}">${label} · ${hz} Hz</option>`);
  }
  goalSelect.innerHTML = opts.join('');
  goalSelect.value = prev;
  playGoalBtn?.classList.toggle('hidden', goalSelect.value === 'auto');
}

function playReferenceTone(freq, durSec = 1.1) {
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const osc2 = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = 'sine';
  osc2.type = 'triangle';
  osc.frequency.value = freq;
  osc2.frequency.value = freq * 2;
  const g2 = ctx.createGain();
  g2.gain.value = 0.14;
  g.gain.setValueAtTime(0.001, now);
  g.gain.linearRampToValueAtTime(0.22, now + 0.03);
  g.gain.exponentialRampToValueAtTime(0.001, now + durSec);
  osc.connect(g);
  osc2.connect(g2).connect(g);
  g.connect(ctx.destination);
  osc.start(now);
  osc2.start(now);
  osc.stop(now + durSec + 0.05);
  osc2.stop(now + durSec + 0.05);
  setTimeout(() => ctx.close().catch(() => {}), (durSec + 0.15) * 1000);
}

goalSelect?.addEventListener('change', () => {
  const isAuto = goalSelect.value === 'auto';
  playGoalBtn?.classList.toggle('hidden', isAuto);
  if (lastMetrics && !els.fileInput.disabled) refreshAnalysis();
});

playGoalBtn?.addEventListener('click', () => {
  const m = Number(goalSelect?.value);
  if (Number.isFinite(m)&&!isRecording){
    els.reportAudioPlayer.pause();
    referenceUntil=performance.now()+1400;
    playReferenceTone(midiToFreq(m), 1.2);
  }
});

function applyReportLanguageUI() {
  const isZh = currentLang === 'zh';
  const langLabel = document.getElementById('langLabel');
  if (langLabel) langLabel.textContent = isZh ? 'EN' : '中文';

  const dict = FULL_I18N[currentLang] || FULL_I18N.en;
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (dict[key]) el.textContent = dict[key];
  });

  const hero = document.getElementById('heroTitle');
  if (hero) {
    hero.innerHTML = isZh
      ? '唱一段，<span class="mint-gradient-text">看见你的声音</span>'
      : 'Sing a Phrase, <span class="mint-gradient-text">See Your Voice</span>';
  }

  const map = {
    reportTitleLabel: isZh ? '声乐分析报告' : 'Vocal analysis',
    lblPitch: isZh ? '绝对偏差均值' : 'Mean abs. error',
    lblThroat: isZh ? '最长音段' : 'Longest hold',
    lblBreath: isZh ? '长音音量变化' : 'Level change',
    lblBlend: isZh ? '长音波动幅度' : 'Pitch spread',
    reportDrillHeading: isZh ? '建议练习' : 'Suggested exercise',
  };
  Object.entries(map).forEach(([id, txt]) => {
    const el = document.getElementById(id);
    if (el) el.textContent = txt;
  });

  const abBtn = document.getElementById('fxAbBtn');
  if (abBtn) {
    const isRaw = abBtn.textContent.includes('RAW') || abBtn.textContent.includes('干声');
    abBtn.textContent = isZh ? (isRaw ? '原始干声 (关闭特效)' : '棚录特效已开启') : (isRaw ? 'RAW DRY (Bypass)' : 'FX ON (Studio)');
  }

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

  populateGoalSelect();
  initWarmupsUI();
  renderHistoryList();
  if (pianoCtrl) pianoCtrl.syncLang();
  if (hasRenderedReport && lastMetrics && !els.fileInput.disabled) {
    refreshAnalysis();
  } else if (lastPitchHistory.length) {
    renderNoteAuditTable(lastPitchHistory);
  }
}

document.getElementById('langToggleBtn')?.addEventListener('click', () => {
  currentLang = currentLang === 'zh' ? 'en' : 'zh';
  localStorage.setItem('vc_lang', currentLang);
  applyReportLanguageUI();
});

// ======================== DOM 引用 ========================
const els = {
  recordBtn: document.getElementById('recordBtn'),
  recordBtnText: document.getElementById('recordBtnText'),
  fileInput: document.getElementById('fileInput'),
  sampleDemoBtn: document.getElementById('sampleDemoBtn'),
  refToneBtn: document.getElementById('refToneBtn'),
  statusText: document.getElementById('statusText'),
  statusDot: document.getElementById('statusDot'),
  liveNote: document.getElementById('liveNote'),
  liveCents: document.getElementById('liveCents'),
  timerDisplay: document.getElementById('timerDisplay'),
  silkCanvas: document.getElementById('silkWaveCanvas'),
  livePitchOverlay: document.getElementById('livePitchOverlay'),
  reportSection: document.getElementById('reportSection'),
  reportAudioWrap: document.getElementById('reportAudioWrap'),
  reportAudioPlayer: document.getElementById('reportAudioPlayer'),
  reportDualCanvas: document.getElementById('reportDualCanvas'),
  engineBadge: document.getElementById('engineBadge'),
  overallScore: document.getElementById('overallScore'),
  vocalRange: document.getElementById('vocalRange'),
  avgCents: document.getElementById('avgCents'),
  statVoicedRatio: document.getElementById('statVoicedRatio'),
  statPeakDb: document.getElementById('statPeakDb'),
  scorePitch: document.getElementById('scorePitch'),
  scoreThroat: document.getElementById('scoreThroat'),
  scoreBreath: document.getElementById('scoreBreath'),
  scoreBlend: document.getElementById('scoreBlend'),
  coachSummary: document.getElementById('coachSummary'),
  issuesGrid: document.getElementById('issuesGrid'),
  noteAuditTable: document.getElementById('noteAuditTable'),
  auditSubtitle: document.getElementById('auditSubtitle'),
  drillName: document.getElementById('drillName'),
  drillSteps: document.getElementById('drillSteps'),
  jumpDrillBtn: document.getElementById('jumpDrillBtn'),
  unlockPlanBtn: document.getElementById('unlockPlanBtn'),
  headerCtaBtn: document.getElementById('headerCtaBtn'),
  waitlistModal: document.getElementById('waitlistModal'),
  closeModalBtn: document.getElementById('closeModalBtn'),
  waitlistForm: document.getElementById('waitlistForm'),
  leadEmail: document.getElementById('leadEmail'),
  leadGoal: document.getElementById('leadGoal'),
  waitlistFeedback: document.getElementById('waitlistFeedback'),
  // Tuner
  voiceRangeSelect: document.getElementById('voiceRangeSelect'),
  tunerToggleBtn: document.getElementById('tunerToggleBtn'),
  tunerClearBtn: document.getElementById('tunerClearBtn'),
  tunerBigNote: document.getElementById('tunerBigNote'),
  tunerFreq: document.getElementById('tunerFreq'),
  tunerCents: document.getElementById('tunerCents'),
  tunerStatusBadge: document.getElementById('tunerStatusBadge'),
  tunerNeedle: document.getElementById('tunerNeedle'),
  tunerStatus: document.getElementById('tunerStatus'),
  tunerCount: document.getElementById('tunerCount'),
  tunerRange: document.getElementById('tunerRange'),
  tunerNoteList: document.getElementById('tunerNoteList'),
};

// ======================== 3D 流动丝绸声波画布（待机优雅流动 + 录音实时响应音量） ========================
let silkPhase = 0;
let isRecording = false;
function animateSilkWave() {
  const c = els.silkCanvas;
  if (c && !document.getElementById('diagPanel')?.classList.contains('hidden')) {
    const g = c.getContext('2d');
    const w = c.width;
    const h = c.height;
    const isLight = document.documentElement.classList.contains('theme-light');
    g.clearRect(0, 0, w, h);

    // 细腻极简背景网格
    g.strokeStyle = isLight ? 'rgba(15,23,42,0.05)' : 'rgba(255,255,255,0.035)';
    g.lineWidth = 1;
    for (let x = 45; x < w; x += 60) {
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke();
    }
    for (let y = 40; y < h; y += 45) {
      g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke();
    }

    const ampScale = isRecording ? Math.min(1.65, 0.45 + liveRmsLevel * 10) : 0.72;
    const lines = 14;
    const midY = h / 2;

    for (let l = 0; l < lines; l++) {
      const ratio = l / (lines - 1);
      const grad = g.createLinearGradient(0, 0, w, 0);
      grad.addColorStop(0, isLight ? 'rgba(13,148,136,0.45)' : 'rgba(97,239,202,0.58)');
      grad.addColorStop(0.52, isLight ? 'rgba(2,132,199,0.38)' : 'rgba(96,165,250,0.46)');
      grad.addColorStop(1, isLight ? 'rgba(124,58,237,0.34)' : 'rgba(167,139,250,0.45)');

      g.strokeStyle = grad;
      g.lineWidth = l === 6 ? 1.8 : 1.05;
      g.globalAlpha = 0.22 + Math.sin(ratio * Math.PI) * 0.65;
      g.beginPath();

      for (let x = 0; x <= w; x += 8) {
        const nx = x / w;
        const env = Math.pow(Math.sin(nx * Math.PI), 1.45);
        const wave1 = Math.sin(nx * 10.5 + silkPhase + l * 0.22) * 34;
        const wave2 = Math.sin(nx * 5.2 - silkPhase * 0.7 + l * 0.14) * 20;
        const spread = (ratio - 0.5) * 44 * env;
        const y = midY + (wave1 + wave2 + spread) * env * ampScale;
        if (x === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
    }
    g.globalAlpha = 1;

    // 录音进行时叠加发光实时音高轨迹曲线（融合丝绸美学与专业音高可视反馈）
    if (isRecording && pitchHistory.length > 1) {
      const recent = pitchHistory.slice(-140);
      const minMidi = 45;
      const maxMidi = 79;
      g.lineWidth = 2.6;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      for (let i = 1; i < recent.length; i++) {
        const a = recent[i - 1];
        const b = recent[i];
        if (a.midi < 0 || b.midi < 0) continue;
        const x1 = ((i - 1) / Math.max(1, recent.length - 1)) * w;
        const x2 = (i / Math.max(1, recent.length - 1)) * w;
        const y1 = h - ((Math.max(minMidi, Math.min(maxMidi, a.midi)) - minMidi) / (maxMidi - minMidi)) * (h - 36) - 18;
        const y2 = h - ((Math.max(minMidi, Math.min(maxMidi, b.midi)) - minMidi) / (maxMidi - minMidi)) * (h - 36) - 18;
        const absC = Math.abs(centsFrom(b.midi,targetMidi()));
        g.strokeStyle = absC <= 25 ? (isLight ? '#0D9488' : '#61EFCA') : absC <= 32 ? '#F59E0B' : '#FB7185';
        g.beginPath();
        g.moveTo(x1, y1);
        g.lineTo(x2, y2);
        g.stroke();
      }
    }

    silkPhase += isRecording ? 0.065 : 0.022;
  }
  requestAnimationFrame(animateSilkWave);
}
animateSilkWave();

// ======================== 核心声学特征提取（含真实异常时间戳扫描） ========================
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
  if (res.freq <= 0 || res.clarity < 0.72) {
    return { freq: -1, rms: res.rms, clarity: res.clarity };
  }
  return res;
}

function targetMidi() {
  return !goalSelect?.value || goalSelect.value === 'auto' ? null : Number(goalSelect.value);
}
function refreshAnalysis(){
  const r=buildLocalCoachReport(lastMetrics,currentLang,targetMidi());
  renderReport(r,null,'__demo__',lastPitchHistory,false);
}

// ======================== 报告双曲线图（薄荷绿音高 + 灰音量包络 + 问题红区高亮） ========================
function drawReportDualChart(history, hotspots = []) {
  const c = els.reportDualCanvas;
  if (!c) return;
  const g = c.getContext('2d');
  const w = c.width;
  const h = c.height;
  const isLight = document.documentElement.classList.contains('theme-light');
  g.clearRect(0, 0, w, h);
  if (!history.length) return;

  const padL = 44;
  const padR = 14;
  const padT = 18;
  const padB = 24;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const valid = history.filter((p) => p.midi > 0);
  const maxT = Math.max(1, history.at(-1).t + .04);
  const minMidi = valid.length ? Math.floor(Math.min(...valid.map((p) => p.midi))) - 2 : 48;
  const maxMidi = valid.length ? Math.ceil(Math.max(...valid.map((p) => p.midi))) + 2 : 72;
  const spanMidi = Math.max(6, maxMidi - minMidi);
  const maxRms = Math.max(0.02, ...history.map((p) => p.rms || 0));

  const xOf = (t) => padL + (Math.min(maxT, Math.max(0, t)) / maxT) * plotW;
  const yOfMidi = (m) => padT + (1 - (m - minMidi) / spanMidi) * plotH;

  // 1. 问题区间珊瑚红光带标红
  hotspots.forEach((hs) => {
    const x1 = xOf(hs.startSec);
    const x2 = Math.max(x1 + 18, xOf(hs.endSec));
    g.fillStyle = isLight ? 'rgba(225, 29, 72, 0.12)' : 'rgba(251, 113, 133, 0.16)';
    g.fillRect(x1, padT, x2 - x1, plotH);
    g.strokeStyle = isLight ? 'rgba(225, 29, 72, 0.45)' : 'rgba(251, 113, 133, 0.55)';
    g.lineWidth = 1;
    g.strokeRect(x1, padT, x2 - x1, plotH);
    g.fillStyle = isLight ? '#E11D48' : '#FDA4AF';
    g.font = 'bold 11px -apple-system, sans-serif';
    g.fillText(hs.label || '', x1 + 4, padT + 13);
  });

  // 2. 水平参考网格与左侧音名刻度
  g.font = '10px ui-monospace, monospace';
  g.fillStyle = isLight ? '#64748B' : '#94A3B8';
  const steps = 4;
  for (let i = 0; i <= steps; i++) {
    const m = minMidi + (spanMidi * i) / steps;
    const y = yOfMidi(m);
    g.strokeStyle = isLight ? 'rgba(15,23,42,0.08)' : 'rgba(255,255,255,0.07)';
    g.beginPath(); g.moveTo(padL, y); g.lineTo(w - padR, y); g.stroke();
    g.fillText(midiToNoteName(m).note, 6, y + 3);
  }

  // 底部时间刻度
  for (let s = 0; s <= Math.ceil(maxT); s += Math.max(1, Math.round(maxT / 6))) {
    const x = xOf(s);
    g.fillStyle = isLight ? '#64748B' : '#64748B';
    g.fillText(`${s}s`, x - 6, h - 6);
  }

  // 3. 灰色相对音量包络曲线
  g.beginPath();
  g.strokeStyle = isLight ? 'rgba(100,116,139,0.45)' : 'rgba(148,163,184,0.38)';
  g.lineWidth = 1.5;
  history.forEach((p, idx) => {
    const x = xOf(p.t);
    const y = padT + plotH - ((p.rms || 0) / maxRms) * (plotH * 0.42);
    if (idx === 0) g.moveTo(x, y);
    else g.lineTo(x, y);
  });
  g.stroke();

  // 4. 青/薄荷绿音高主曲线（偏离大的片段自动变珊瑚红）
  g.lineWidth = 2.8;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (let i = 1; i < history.length; i++) {
    const a = history[i - 1];
    const b = history[i];
    if (a.midi < 0 || b.midi < 0 || b.t - a.t > 0.6) continue;
    const absC = Math.abs(centsFrom(b.midi,targetMidi()));
    g.strokeStyle = absC <= 25 ? (isLight ? '#0D9488' : '#61EFCA') : absC <= 32 ? '#F59E0B' : '#FB7185';
    g.beginPath();
    g.moveTo(xOf(a.t), yOfMidi(a.midi));
    g.lineTo(xOf(b.t), yOfMidi(b.midi));
    g.stroke();
  }
}

// ======================== 精准跳转回放（供问题卡片与逐音核对共用） ========================
let stopAt = null;
els.reportAudioPlayer.addEventListener('pause',()=>{stopAt=null;});
function seekAndPlayReportAudio(sec,end) {
  const player=els.reportAudioPlayer;
  if (!player.src || isRecording) return;
  player.currentTime=Math.max(0,sec);
  const clip={end};
  stopAt=clip;
  function check(){
    if (stopAt!==clip || player.paused) return;
    if (player.currentTime>=end) player.pause();
    else requestAnimationFrame(check);
  }
  player.play().then(check).catch(()=>{stopAt=null;});
}

// ======================== 逐音核对列表（支持 61 半音对照音实时重算） ========================
function renderNoteAuditTable(history) {
  const container = els.noteAuditTable;
  if (!container) return;
  const zh = currentLang === 'zh';
  const goalVal = goalSelect?.value || 'auto';
  const isFixedGoal = goalVal !== 'auto' && Number.isFinite(Number(goalVal));
  const goalMidi = isFixedGoal ? Number(goalVal) : null;

  if (els.auditSubtitle) {
    if (isFixedGoal) {
      const gn = midiToNoteName(goalMidi).note;
      const ghz = midiToFreq(goalMidi).toFixed(2);
      els.auditSubtitle.textContent = zh
        ? `当前对照音：${gn} (${ghz} Hz) — 全表已按该目标音实时重算音分偏差`
        : `Target Reference: ${gn} (${ghz} Hz) — All rows recalculated live against this note`;
    } else {
      els.auditSubtitle.textContent = zh
        ? '当前模式：旋律就近半音比对（切换上方「对照音」可立即重算）'
        : 'Mode: Nearest semitone comparison (change Reference Pitch above to recalculate live)';
    }
  }

  const rows = [];
  for (const {start:sec,end,mid:avgMidi,cents} of lastReport.rows) {
    const freq=midiToFreq(avgMidi);
    const noteObj=midiToNoteName(avgMidi);
    const absC = Math.abs(cents);
    let badgeHtml = '';
    if (absC <= 25) {
      badgeHtml = `<span class="px-2 py-0.5 rounded-full bg-[#61EFCA]/15 text-[#61EFCA] font-semibold">${zh ? '居中' : 'Centered'} (${cents >= 0 ? '+' : ''}${cents}¢)</span>`;
    } else if (cents > 0) {
      badgeHtml = `<span class="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-400 font-semibold">${zh ? `偏高 +${cents} 音分` : `Sharp +${cents}¢`}</span>`;
    } else {
      badgeHtml = `<span class="px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-400 font-semibold">${zh ? `偏低 ${cents} 音分` : `Flat ${cents}¢`}</span>`;
    }

    rows.push(`
      <div class="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div class="flex items-center gap-3 font-mono">
          <span class="text-zinc-500 w-12">${sec.toFixed(2)}s</span>
          <span class="font-bold text-white w-10">${noteObj.note}</span>
          <span class="text-zinc-400 w-20">${freq.toFixed(1)} Hz</span>
        </div>
        <div class="flex items-center gap-2.5">
          ${badgeHtml}
          <button type="button" data-seek-sec="${sec}" data-end="${end}" class="audit-replay-btn px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-[#61EFCA]/20 text-zinc-200 hover:text-[#61EFCA] text-[11px] font-medium transition cursor-pointer">
            ▶ ${zh ? '回听音段' : 'Replay'}
          </button>
        </div>
      </div>`);
  }

  container.innerHTML = rows.length
    ? rows.join('')
    : `<div class="py-4 text-center text-xs text-zinc-500">${zh ? '未提取到可核对的稳定音高段。' : 'No steady pitched frames detected.'}</div>`;

  container.querySelectorAll('.audit-replay-btn').forEach((btn) => {
    btn.addEventListener('click', () => seekAndPlayReportAudio(Number(btn.dataset.seekSec),Number(btn.dataset.end)));
  });
}

// ======================== 渲染录音分析报告 ========================
let hasRenderedReport = false;

function renderReport(report, audioBlob = null, clipTitle = '', historySnapshot = [], shouldScroll = true) {
  hasRenderedReport = true;
  lastReport = report;
  lastPitchHistory = historySnapshot.slice();

  els.reportSection.classList.remove('hidden');
  const cn=currentLang==='zh';
  const demo=lastMetrics.source==='demo_clip';
  const val=(n,unit,sign=false)=>n==null?'—':(sign&&n>0?'+':'')+n+unit;
  els.engineBadge.textContent=demo?(cn?'合成示例':'Synth demo'):(cn?'本机测量':'On device');
  els.overallScore.textContent=val(report.within,'%');
  document.getElementById('reportUnitLabel').textContent=report.usable
    ? (cn?'落在 '+report.reference+' ±25 音分内':'within ±25¢ of '+report.reference)
    : (cn?'有效声音不足':'Not enough signal');
  els.vocalRange.textContent=report.vocalRange;
  els.avgCents.textContent=val(report.avgCents,'¢',true);
  els.statVoicedRatio.textContent=val(report.acousticStats.voicedRatio,'%');
  els.statPeakDb.textContent=val(report.acousticStats.peakDbfs,' dBFS');
  els.scorePitch.textContent=val(report.absCents,'¢');
  els.scoreThroat.textContent=val(report.held,' s');
  els.scoreBreath.textContent=val(report.levelChange,' dB',true);
  els.scoreBlend.textContent=val(report.longWidth,'¢');
  const last=lastMetrics.pool.at(-1);
  els.liveCents.className='text-zinc-400 font-bold';
  els.liveNote.textContent=report.usable?noteName(last.midi):'—';
  els.liveCents.textContent=report.usable?val(Math.round(centsFrom(last.midi,targetMidi())),'¢',true):'—';
  document.getElementById('analysisMethod').textContent=cn
    ? '每 40 毫秒检测一次。只统计连续约 0.16 秒以上的音段。主数字是其中距参照音不超过 25 音分的时间占比。带正负号的均值反映方向，绝对偏差不会正负抵消。最长音段需至少 0.75 秒，波动取音高第 90 与第 10 百分位之差，音量比较末尾和开头各四分之一段的均方根中位数。仅凭这些数据无法判断喉位、漏气或真假声切换。'
    : '40 ms frames grouped into notes of at least 0.16 s. The percentage uses only those frames within 25 cents of their reference. Signed errors can cancel, absolute errors cannot. For the longest hold (≥0.75 s), spread is P90 minus P10 and level change compares median RMS of the final and first quarters. These measures cannot establish throat position, airflow or vocal register.';
  document.getElementById('listenAdvice').textContent='';
  els.coachSummary.textContent = report.coachSummary;

  if (audioBlob && els.reportAudioPlayer && els.reportAudioWrap) {
    if (lastAudioUrl) URL.revokeObjectURL(lastAudioUrl);
    lastAudioUrl = URL.createObjectURL(audioBlob);
    els.reportAudioPlayer.src = lastAudioUrl;
    els.reportAudioWrap.classList.remove('hidden');
  }

  const zh = currentLang === 'zh';
  els.jumpDrillBtn.hidden=!report.usable;
  els.issuesGrid.innerHTML = (report.issues || [])
    .map(
      (issue) => `
      <div class="studio-card rounded-2xl p-5 border-l-4 border-l-rose-400 space-y-2">
        <div class="flex items-center justify-between gap-2">
          <span class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-rose-500/15 text-rose-300 border border-rose-500/30">${issue.badge}</span>
          <button type="button" data-seek-sec="${issue.timestampSec}" data-end="${issue.endSec}" class="issue-replay-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#61EFCA]/12 hover:bg-[#61EFCA]/25 text-[#61EFCA] font-mono text-[11px] font-semibold transition cursor-pointer">
            ▶ ${zh ? `跳至 ${issue.timestamp} 回听` : `Play ${issue.timestamp}`}
          </button>
        </div>
        <h4 class="font-bold text-sm text-white">${issue.title}</h4>
        <p class="text-xs text-zinc-400 leading-relaxed">${issue.why}</p>
      </div>`
    )
    .join('');

  els.issuesGrid.querySelectorAll('.issue-replay-btn').forEach((btn) => {
    btn.addEventListener('click', () => seekAndPlayReportAudio(Number(btn.dataset.seekSec),Number(btn.dataset.end)));
  });

  els.drillName.textContent = report.primaryDrill.name;
  els.drillSteps.innerHTML = report.primaryDrill.steps.map((s) => `<li class="leading-relaxed">${s}</li>`).join('');

  if (els.jumpDrillBtn) {
    els.jumpDrillBtn.onclick = () => {
      els.reportAudioPlayer.pause();
      switchMode('warmups');
      const drillId = report.primaryDrill?.id;
      if (drillId) {
        const targetBtn = document.querySelector(`.warmup-start-btn[data-warmup-id="${drillId}"]`);
        if (targetBtn) targetBtn.click();
      }
    };
  }

  drawReportDualChart(lastPitchHistory, report.hotspots || []);
  renderNoteAuditTable(lastPitchHistory);

  // 保存到 IndexedDB 历史库（试听示例与语言刷新不重复入库，录音与上传永久入库）
  if (clipTitle !== '__demo__' && report.usable) {
    saveDiagnosisHistory(report, audioBlob, clipTitle).catch(()=>{els.statusText.textContent=zh?'报告已生成，历史记录保存失败':'Report ready. Unable to save history.';});
  }
  if (shouldScroll) {
    els.reportSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

let currentClip=null;
function runDiagnosis(frames,duration,source,audioBlob,clipTitle,hop=.04) {
  lastMetrics=measureTake(frames,Math.min(duration,30),source,hop);
  const report=buildLocalCoachReport(lastMetrics,currentLang,targetMidi());
  currentClip=source==='demo_clip'||!report.usable||duration>30.1?null:audioBlob;
  renderReport(report,audioBlob,clipTitle,frames);
  const zh=currentLang==='zh';
  els.statusText.textContent=!report.usable?(zh?'请重新清唱':'Try again'):duration>30.1
    ? (zh?'已分析前 30 秒':'First 30 seconds analyzed'):(zh?'报告已生成':'Report ready');
  const local=['localhost','127.0.0.1'].includes(location.hostname);
  document.getElementById('listenBox').hidden=!(local&&currentClip&&currentClip.size<8*1024*1024);
}

document.getElementById('listenBtn').addEventListener('click',async e=>{
  const clip=currentClip, report=lastReport, btn=e.currentTarget;
  const zh=currentLang==='zh', output=document.getElementById('listenAdvice');
  if (!clip||!report.usable||!['localhost','127.0.0.1'].includes(location.hostname)) return;
  if (!confirm(zh?'将这段录音发送到 Google Gemini 获取听感建议，可能产生 API 费用。继续吗？':'Send this clip to Google Gemini for listening feedback? API costs may apply.')) return;
  btn.disabled=true;
  output.textContent=zh?'正在听取录音…':'Listening…';
  try {
    const res=await fetch('/api/analyze',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({consent:true,audioBase64:await blobToBase64(clip),mimeType:clip.type,lang:currentLang,
        segments:report.issues.map(i=>[i.timestampSec,i.endSec])}),signal:AbortSignal.timeout(30000)});
    const result=await res.json();
    if (!res.ok||!result.advice) throw Error();
    if(lastReport===report) output.textContent='Gemini · '+result.advice;
  } catch {
    if(lastReport===report) output.textContent=zh?'Gemini 暂不可用。以上仍为本机测量。':'Gemini unavailable. Local measurements remain available.';
  } finally {btn.disabled=false;}
});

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

// ======================== 录音分析 ========================
let mediaStream = null;
let audioCtx = null;
let analyser = null;
let mediaRecorder = null;
let audioChunks = [];
let pitchHistory = [];
let rawMidiWindow = [];
let rafId = null;
let timerId = null;
let startTime = 0, referenceUntil=0;

function setBusy(busy){
  els.fileInput.disabled=els.sampleDemoBtn.disabled=busy;
  playGoalBtn.disabled=els.refToneBtn.disabled=busy;
  if (busy && refOsc) {els.refToneBtn.disabled=false;els.refToneBtn.click();els.refToneBtn.disabled=true;}
  els.recordBtn.disabled=busy&&!isRecording;
  if(busy) {
    els.reportAudioPlayer.pause();
    els.reportSection.classList.add('hidden');
    els.liveNote.textContent=els.liveCents.textContent='—';
  }
}
async function startRecording() {
  setBusy(true);
  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    if(performance.now()<referenceUntil)await new Promise(r=>setTimeout(r,referenceUntil-performance.now()));
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const source = audioCtx.createMediaStreamSource(mediaStream);
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 4096;
    source.connect(analyser);

    audioChunks = [];
    pitchHistory = [];
    rawMidiWindow = [];
    mediaRecorder = new MediaRecorder(mediaStream);
    mediaRecorder.ondataavailable = (e) => { if (e.data.size > 0) audioChunks.push(e.data); };
    mediaRecorder.start();

    isRecording = true;
    els.recordBtn.disabled=false;
    startTime = Date.now();
    els.recordBtnText.textContent = currentLang === 'zh' ? '停止并生成报告' : 'Stop & Diagnose';
    els.recordBtn.classList.add('pulse-ring');
    els.livePitchOverlay?.classList.remove('hidden');
    els.statusText.textContent = currentLang === 'zh' ? '正在录音监听… 清唱 10–30 秒' : 'Recording... Sing 10–30 seconds';

    const buf = new Float32Array(analyser.fftSize);
    const loop = () => {
      if (!isRecording) return;
      analyser.getFloatTimeDomainData(buf);
      const { freq, rms } = detectVocalFrame(buf, audioCtx.sampleRate);
      liveRmsLevel = rms;
      if (freq > 0) {
        const rawMidi = freqToMidi(freq);
        if (rawMidiWindow.length && Math.abs(rawMidi - rawMidiWindow[rawMidiWindow.length - 1]) > 0.8) {
          rawMidiWindow = [rawMidi];
        } else {
          rawMidiWindow.push(rawMidi);
          if (rawMidiWindow.length > 3) rawMidiWindow.shift();
        }
        const midi = medianFilterMidi(rawMidiWindow);
        const { note } = midiToNoteName(midi);
        const cents=Math.round(centsFrom(midi,targetMidi()));
        els.liveNote.textContent = note;
        els.liveCents.textContent = `${cents > 0 ? '+' : ''}${cents}¢`;
        els.liveCents.className =
          Math.abs(cents) <= 25 ? 'text-[#61EFCA] font-bold' : Math.abs(cents) <= 30 ? 'text-amber-400 font-bold' : 'text-rose-400 font-bold';
        if (els.livePitchOverlay) els.livePitchOverlay.textContent = `${note} · ${freq.toFixed(1)} Hz · ${cents >= 0 ? '+' : ''}${cents}¢`;
        pitchHistory.push({ midi, cents, rms, t: (Date.now() - startTime) / 1000 });
      } else {
        rawMidiWindow = [];
        els.liveNote.textContent=els.liveCents.textContent=els.livePitchOverlay.textContent="—";
        pitchHistory.push({ midi: -1, cents: 0, rms, t: (Date.now() - startTime) / 1000 });
      }
      rafId = requestAnimationFrame(loop);
    };
    loop();

    timerId = setInterval(() => {
      const sec = Math.floor((Date.now() - startTime) / 1000);
      els.timerDisplay.textContent = `00:${String(sec).padStart(2, '0')}`;
      if (sec >= 30) stopRecording();
    }, 250);
  } catch (err) {
    mediaStream?.getTracks().forEach(t=>t.stop());
    audioCtx?.close().catch(()=>{});
    isRecording=false; setBusy(false);
    els.statusText.textContent =
      currentLang === 'zh'
        ? `麦克风不可用（${err.message}），可直接上传音频或点「试听示例」。`
        : `Mic unavailable (${err.message}). Upload an audio file or tap Try Demo.`;
  }
}

async function stopRecording() {
  if (!isRecording) return;
  isRecording = false;
  liveRmsLevel = 0.08;
  cancelAnimationFrame(rafId);
  clearInterval(timerId);
  els.recordBtnText.textContent = currentLang === 'zh' ? '开始录音' : 'Start Recording';
  els.recordBtn.classList.remove('pulse-ring');
  els.livePitchOverlay?.classList.add('hidden');

  const durationSec = (Date.now() - startTime) / 1000;
  setBusy(true);
  const zh=currentLang==='zh';
  els.statusText.textContent=zh?'正在分析录音…':'Analyzing…';
  try {
    await new Promise((resolve,reject)=>{
      mediaRecorder.onstop=resolve;
      mediaRecorder.onerror=reject;
      mediaRecorder.stop();
    });
    mediaStream.getTracks().forEach(t=>t.stop());
    const blob=new Blob(audioChunks,{type:mediaRecorder.mimeType||'audio/webm'});
    const title=zh?'麦克风清唱录音':'Mic Vocal Recording';
    try {
      await analyzeArrayBuffer(await blob.arrayBuffer(),blob,title,'mic');
    } catch {
      // Use only captured frames when a browser cannot decode its own codec.
      const fallback=[];
      let i=0;
      for(let t=0;t<Math.min(30,durationSec);t+=.04){
        while(i<pitchHistory.length && pitchHistory[i].t<t-.02)i++;
        const p=pitchHistory[i];
        if(p&&Math.abs(p.t-t)<.02){fallback.push({...p,t});i++;}
        else fallback.push({midi:-1,t,rms:0});
      }
      runDiagnosis(fallback,durationSec,'mic',blob,title);
    }
  } catch {
    els.statusText.textContent=zh?'未能读取录音，请重试。':'Recording failed. Please retry.';
  } finally {
    mediaStream?.getTracks().forEach(t=>t.stop());
    audioCtx?.close().catch(()=>{});
    setBusy(false);
  }
}

els.recordBtn?.addEventListener('click', () => {
  if (isRecording) stopRecording();
  else startRecording();
});

// ======================== 上传音频解码分析 ========================
async function analyzeArrayBuffer(arrayBuf, blob, clipTitle, source = 'upload') {
  const decodeCtx = new (window.AudioContext || window.webkitAudioContext)();
  try {
    const audioBuf=await decodeCtx.decodeAudioData(arrayBuf.slice(0));
    const frames=scanRecording(audioBuf,detectPitchYIN);
    els.timerDisplay.textContent='00:'+String(Math.min(30,Math.round(audioBuf.duration))).padStart(2,'0');
    runDiagnosis(frames,audioBuf.duration,source,blob,clipTitle);
  } finally {decodeCtx.close().catch(()=>{});}
}

els.fileInput?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  setBusy(true);
  try {
    els.statusText.textContent = currentLang === 'zh' ? `正在解码「${file.name}」并提取声学特征…` : `Analyzing "${file.name}"...`;
    const arrayBuf = await file.arrayBuffer();
    const savedBlob = new Blob([arrayBuf], { type: file.type || 'audio/mpeg' });
    const cleanName = file.name.replace(/\.[^.]+$/, '');
    await analyzeArrayBuffer(arrayBuf, savedBlob, cleanName, 'upload');
  } catch (err) {
    els.statusText.textContent = currentLang === 'zh' ? `无法解码该音频：${err.message}` : `Decode error: ${err.message}`;
  } finally {
    setBusy(false);
    e.target.value = '';
  }
});

// ======================== 「试听示例」真实合成 8 秒带起伏人声示范 WAV ========================
function buildSampleVocalWav() {
  const sr = 22050;
  // Synthetic notes with known offsets, including a G3 at -28 cents.
  const phrases = [
    { midi: 60.0, dur: 1.0, vol: 0.42 },
    { midi: 62.0, dur: 1.0, vol: 0.45 },
    { midi: 64.0, dur: 1.0, vol: 0.48 },
    { midi: 67.0 - 0.28, dur: 1.4, vol: 0.44 },
    { midi: 69.0 - 0.24, dur: 1.2, vol: 0.36 },
    { midi: 64.0 - 0.08, dur: 1.1, vol: 0.30 },
    { midi: 60.0 - 0.14, dur: 1.3, vol: 0.22 },
  ];
  const totalSec = phrases.reduce((s, p) => s + p.dur, 0);
  const totalSamples = Math.floor(sr * totalSec);
  const pcm = new Int16Array(totalSamples);
  let cursor = 0;
  let phase = 0;
  phrases.forEach((seg) => {
    const len = Math.floor(seg.dur * sr);
    const baseFreq = midiToFreq(seg.midi);
    for (let i = 0; i < len && cursor + i < totalSamples; i++) {
      const t = i / sr;
      const vib = 1 + Math.sin(2 * Math.PI * 5.2 * t) * 0.004;
      phase += (2 * Math.PI * baseFreq * vib) / sr;
      const env = Math.min(1, t / 0.06) * Math.min(1, (seg.dur - t) / 0.1);
      const wave = Math.sin(phase) * 0.65 + Math.sin(phase * 2) * 0.25 + Math.sin(phase * 3) * 0.1;
      pcm[cursor + i] = Math.max(-32767, Math.min(32767, Math.round(wave * env * seg.vol * 32767)));
    }
    cursor += len;
  });

  const buf = new ArrayBuffer(44 + pcm.byteLength);
  const view = new DataView(buf);
  const wStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
  wStr(0, 'RIFF');
  view.setUint32(4, 36 + pcm.byteLength, true);
  wStr(8, 'WAVE');
  wStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  wStr(36, 'data');
  view.setUint32(40, pcm.byteLength, true);
  new Int16Array(buf, 44).set(pcm);
  return { arrayBuf: buf, blob: new Blob([buf], { type: 'audio/wav' }) };
}

els.sampleDemoBtn?.addEventListener('click', async () => {
  setBusy(true);
  els.statusText.textContent=currentLang==='zh'?'正在分析合成示例…':'Analyzing demo…';
  try {
    const {arrayBuf,blob}=buildSampleVocalWav();
    await analyzeArrayBuffer(arrayBuf,blob,'__demo__','demo_clip');
  } catch {
    els.statusText.textContent=currentLang==='zh'?'示例解码失败':'Unable to decode demo';
  } finally {setBusy(false);}
});

// ======================== 440Hz 音叉 ========================
let refOscCtx = null;
let refOsc = null;
els.refToneBtn?.addEventListener('click', () => {
  if (refOsc) {
    refOsc.stop();
    refOscCtx.close();
    refOsc = null;
    refOscCtx = null;
    els.refToneBtn.textContent = currentLang === 'zh' ? '440Hz 标准音 A3' : '440Hz A3';
    return;
  }
  refOscCtx = new (window.AudioContext || window.webkitAudioContext)();
  refOsc = refOscCtx.createOscillator();
  const gain = refOscCtx.createGain();
  refOsc.type = 'sine';
  refOsc.frequency.value = 440.0;
  gain.gain.value = 0.15;
  refOsc.connect(gain).connect(refOscCtx.destination);
  refOsc.start();
  els.refToneBtn.textContent = currentLang === 'zh' ? '⏹ 停止 440Hz' : '⏹ Stop 440Hz';
});

// ======================== 7 天计划 Waitlist 弹窗 + Gmail 留资转发 ========================
function openWaitlist() {
  els.waitlistModal?.classList.remove('hidden');
  els.waitlistModal?.classList.add('flex');
}
els.unlockPlanBtn?.addEventListener('click', openWaitlist);
els.headerCtaBtn?.addEventListener('click', openWaitlist);
els.closeModalBtn?.addEventListener('click', () => {
  els.waitlistModal?.classList.add('hidden');
  els.waitlistModal?.classList.remove('flex');
});

els.waitlistForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = els.leadEmail.value.trim();
  const goal = els.leadGoal.value.trim();
  els.waitlistFeedback.classList.remove('hidden');
  els.waitlistFeedback.textContent = currentLang === 'zh' ? '正在提交你的创始席位申请…' : 'Reserving your founding access...';

  const saved = JSON.parse(localStorage.getItem('vc_waitlist') || '[]');
  saved.push({ email, goal, lang: currentLang, ts: new Date().toISOString() });
  localStorage.setItem('vc_waitlist', JSON.stringify(saved));

  try {
    await fetch(LEAD_FORWARD_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        _subject: `VocoFix 7-Day Trial Lead: ${email}`,
        _captcha: 'false',
        email,
        vocal_goal: goal || '(not specified)',
        plan: '7-Day Free Trial -> $9.99/mo (monthly only, no annual)',
        language: currentLang,
        page_url: window.location.href,
      }),
    });
  } catch {}

  els.waitlistFeedback.textContent =
    currentLang === 'zh'
      ? `已成功锁定创始席位！专属 7 天声音修复计划将发送至 ${email}。`
      : `You're on the Founding List! We'll send your 7-day vocal fix plan to ${email} soon.`;
  els.waitlistForm.reset();
});

// ======================== 顶栏 7 大独立功能切换 ========================
function switchMode(mode) {
  if (mode !== 'diag') els.reportAudioPlayer.pause();
  if (isRecording) stopRecording();
  if (tunerActive) stopTuner();
  if (rangeActive) stopRangeTest();
  if (volocoCtrl) volocoCtrl.stopAll();
  if (pianoCtrl) pianoCtrl.stopAll();

  const panels = {
    diag: document.getElementById('diagPanel'),
    warmups: document.getElementById('warmupsPanel'),
    range: document.getElementById('rangePanel'),
    tuner: document.getElementById('tunerPanel'),
    piano: document.getElementById('pianoPanel'),
    fx: document.getElementById('fxPanel'),
    history: document.getElementById('historyPanel'),
  };
  Object.entries(panels).forEach(([k, el]) => {
    if (!el) return;
    el.classList.toggle('hidden', k !== mode);
  });

  // 练声工具需要宽版容纳 2 八度大钢琴 + 4 张并排练声曲卡片；其余页面保持居中极简 max-w-3xl
  const mainContainer = document.getElementById('mainContainer');
  if (mainContainer) {
    mainContainer.classList.toggle('max-w-4xl', mode === 'piano');
    mainContainer.classList.toggle('max-w-3xl', mode !== 'piano');
  }

  if (mode === 'history') renderHistoryList();

  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.classList.toggle('top-tab-active', btn.getAttribute('data-view') === mode);
  });
}

document.querySelectorAll('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => switchMode(btn.getAttribute('data-view')));
});
document.getElementById('brandHomeBtn')?.addEventListener('click', () => switchMode('diag'));

// ======================== 音域声部测试（450ms 稳态门控） ========================
let rangeActive = false;
let rangeCtx = null;
let rangeStream = null;
let rangeRaf = null;
let rangeMinMidi = Infinity;
let rangeMaxMidi = -Infinity;
let rangeStableMidi = null;
let rangeStableStartMs = 0;

const rangeBtn = document.getElementById('rangeTestBtn');
const rangeLowEl = document.getElementById('rangeLowNote');
const rangeHighEl = document.getElementById('rangeHighNote');
const rangeOctEl = document.getElementById('rangeOctaves');
const rangeHintEl = document.getElementById('rangeLiveHint');
const rangeResultCard = document.getElementById('rangeResultCard');
const rangeTypeEl = document.getElementById('rangeVoiceType');
const rangeDescEl = document.getElementById('rangeVoiceDesc');

async function startRangeTest() {
  try {
    rangeStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    rangeCtx = new (window.AudioContext || window.webkitAudioContext)();
    const src = rangeCtx.createMediaStreamSource(rangeStream);
    const an = rangeCtx.createAnalyser();
    an.fftSize = 4096;
    src.connect(an);

    rangeMinMidi = Infinity;
    rangeMaxMidi = -Infinity;
    rangeStableMidi = null;
    rangeStableStartMs = 0;
    rangeActive = true;
    rangeLowEl.textContent = '--';
    rangeHighEl.textContent = '--';
    rangeOctEl.textContent = '--';
    rangeResultCard.classList.add('hidden');
    rangeBtn.textContent = currentLang === 'zh' ? '⏹ 停止并生成声部报告' : '⏹ Stop & Show Voice Type';
    rangeHintEl.textContent = currentLang === 'zh' ? '正在聆听… 最低音和最高音各稳住唱半秒。' : 'Listening... Hold lowest & highest note for 0.5s.';

    const buf = new Float32Array(an.fftSize);
    const loop = () => {
      if (!rangeActive) return;
      an.getFloatTimeDomainData(buf);
      const { freq, rms, clarity } = detectPitchYIN(buf, rangeCtx.sampleRate, { minFreq: 82, maxFreq: 1000, threshold: 0.16, minRms: 0.015 });
      if (freq >= 82 && rms >= 0.015 && clarity >= 0.78) {
        const rounded = Math.round(freqToMidi(freq));
        const now = Date.now();
        if (rangeStableMidi !== null && Math.abs(rounded - rangeStableMidi) <= 1) {
          if (now - rangeStableStartMs >= 450) {
            if (rounded < rangeMinMidi) rangeMinMidi = rounded;
            if (rounded > rangeMaxMidi) rangeMaxMidi = rounded;
            rangeLowEl.textContent = midiToNoteName(rangeMinMidi).note;
            rangeHighEl.textContent = midiToNoteName(rangeMaxMidi).note;
            rangeOctEl.textContent = `${((rangeMaxMidi - rangeMinMidi) / 12).toFixed(1)} Oct`;
          }
        } else {
          rangeStableMidi = rounded;
          rangeStableStartMs = now;
        }
      } else {
        rangeStableMidi = null;
        rangeStableStartMs = 0;
      }
      rangeRaf = requestAnimationFrame(loop);
    };
    loop();
  } catch (err) {
    rangeHintEl.textContent = currentLang === 'zh' ? `麦克风错误：${err.message}` : `Mic error: ${err.message}`;
  }
}

function stopRangeTest() {
  if (!rangeActive) return;
  rangeActive = false;
  cancelAnimationFrame(rangeRaf);
  if (rangeStream) rangeStream.getTracks().forEach((t) => t.stop());
  if (rangeCtx) rangeCtx.close();
  rangeBtn.textContent = currentLang === 'zh' ? '重新测试音域' : 'Test Range Again';
  if (Number.isFinite(rangeMinMidi) && Number.isFinite(rangeMaxMidi)) {
    const match = classifyVoiceType(rangeMinMidi, rangeMaxMidi);
    rangeTypeEl.textContent = `${match.type} (${midiToNoteName(rangeMinMidi).note} – ${midiToNoteName(rangeMaxMidi).note})`;
    rangeDescEl.textContent = match.desc;
    rangeResultCard.classList.remove('hidden');
    rangeHintEl.textContent = currentLang === 'zh' ? '音域测试完成！' : 'Range test complete!';
  }
}

rangeBtn?.addEventListener('click', () => {
  if (rangeActive) stopRangeTest();
  else startRangeTest();
});

// ======================== 自由实时音高检测器 ========================
let tunerActive = false;
let tunerAudioCtx = null;
let tunerAnalyser = null;
let tunerStream = null;
let tunerRafId = null;
let tunerWindow = [];
let detectedNotes = [];
let pendingNote = null;

function renderDetectedNotes() {
  els.tunerCount.textContent = String(detectedNotes.length);
  if (!detectedNotes.length) {
    els.tunerRange.textContent = '--';
    els.tunerNoteList.innerHTML = `<span class="text-xs text-zinc-500">${currentLang === 'zh' ? '唱出一个或多个音符后会自动记录在这里…' : 'Sing one or more notes and they will appear here...'}</span>`;
    return;
  }
  const midis = detectedNotes.map((n) => n.midi);
  els.tunerRange.textContent = `${midiToNoteName(Math.min(...midis)).note} – ${midiToNoteName(Math.max(...midis)).note}`;
  els.tunerNoteList.innerHTML = detectedNotes
    .map((n) => {
      const cls = Math.abs(n.cents) <= 15
        ? 'bg-[#61EFCA]/15 text-[#61EFCA] border-[#61EFCA]/30'
        : Math.abs(n.cents) <= 30
        ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
        : 'bg-rose-500/15 text-rose-300 border-rose-500/30';
      return `<span class="px-2.5 py-1 rounded-lg border text-xs font-mono font-semibold ${cls}">${n.note} <span class="opacity-75">${n.cents >= 0 ? '+' : ''}${n.cents}¢</span></span>`;
    })
    .join('');
}

async function startTuner() {
  try {
    tunerStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    tunerAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const source = tunerAudioCtx.createMediaStreamSource(tunerStream);
    tunerAnalyser = tunerAudioCtx.createAnalyser();
    tunerAnalyser.fftSize = 4096;
    source.connect(tunerAnalyser);

    tunerActive = true;
    tunerWindow = [];
    pendingNote = null;
    els.tunerToggleBtn.textContent = currentLang === 'zh' ? '⏹ 停止监听' : '⏹ Stop Listening';
    els.tunerStatus.textContent = currentLang === 'zh' ? '正在实时监听… 任意唱一个音或旋律。' : 'Listening live... Sing any note.';

    const buf = new Float32Array(tunerAnalyser.fftSize);
    const tick = () => {
      if (!tunerActive) return;
      tunerAnalyser.getFloatTimeDomainData(buf);
      const { freq } = detectVocalFrame(buf, tunerAudioCtx.sampleRate);
      if (freq > 0) {
        const rawMidi = freqToMidi(freq);
        if (tunerWindow.length && Math.abs(rawMidi - tunerWindow[tunerWindow.length - 1]) > 0.8) tunerWindow = [rawMidi];
        else { tunerWindow.push(rawMidi); if (tunerWindow.length > 3) tunerWindow.shift(); }
        const midi = medianFilterMidi(tunerWindow);
        const stableFreq = midiToFreq(midi);
        const { note, cents, rounded } = midiToNoteName(midi);
        els.tunerBigNote.textContent = note;
        els.tunerFreq.textContent = `${stableFreq.toFixed(1)} Hz`;
        els.tunerCents.textContent = `${cents >= 0 ? '+' : ''}${cents}¢`;
        const pct = Math.max(4, Math.min(96, 50 + (cents / 50) * 46));
        els.tunerNeedle.style.left = `${pct}%`;

        const zh = currentLang === 'zh';
        if (Math.abs(cents) <= 15) {
          els.tunerCents.className = 'text-[#61EFCA] font-bold';
          els.tunerStatusBadge.textContent = zh ? '音准居中' : 'In Tune';
        } else if (cents < -15) {
          els.tunerCents.className = 'text-rose-400 font-bold';
          els.tunerStatusBadge.textContent = zh ? '偏低 ↓' : 'Flat ↓';
        } else {
          els.tunerCents.className = 'text-amber-400 font-bold';
          els.tunerStatusBadge.textContent = zh ? '偏高 ↑' : 'Sharp ↑';
        }

        const now = Date.now();
        if (!pendingNote || pendingNote.rounded !== rounded) {
          pendingNote = { rounded, note, cents, startTs: now, committed: false };
        } else if (!pendingNote.committed && now - pendingNote.startTs >= 240) {
          detectedNotes.push({ note, midi: rounded, cents });
          if (detectedNotes.length > 36) detectedNotes.shift();
          renderDetectedNotes();
          pendingNote.committed = true;
        }
      } else {
        tunerWindow = [];
        pendingNote = null;
      }
      tunerRafId = requestAnimationFrame(tick);
    };
    tick();
  } catch (err) {
    els.tunerStatus.textContent = currentLang === 'zh' ? `麦克风错误：${err.message}` : `Mic error: ${err.message}`;
  }
}

function stopTuner() {
  if (!tunerActive) return;
  tunerActive = false;
  cancelAnimationFrame(tunerRafId);
  if (tunerStream) tunerStream.getTracks().forEach((t) => t.stop());
  if (tunerAudioCtx) tunerAudioCtx.close();
  els.tunerToggleBtn.textContent = currentLang === 'zh' ? '开始实时监听' : 'Start Listening';
  els.tunerStatus.textContent = currentLang === 'zh' ? '已暂停，点击开始继续监听。' : 'Paused. Tap Start to continue.';
}

els.tunerToggleBtn?.addEventListener('click', () => (tunerActive ? stopTuner() : startTuner()));
els.tunerClearBtn?.addEventListener('click', () => {
  detectedNotes = [];
  els.tunerBigNote.textContent = '--';
  els.tunerFreq.textContent = '0.0 Hz';
  els.tunerCents.textContent = '0¢';
  els.tunerNeedle.style.left = '50%';
  renderDetectedNotes();
});

// ======================== 初始化全部子模块 ========================
initWarmupsUI();
initMetronome();
renderHistoryList();
volocoCtrl = initVolocoStudio();
pianoCtrl = initPianoKeyboard();
applyReportLanguageUI();

// ======================== PWA 注册与一键桌面安装 ========================
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === '127.0.0.1' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
if (location.hash === '#piano') {
  switchMode('piano');
}

let deferredInstallPrompt = null;
const installAppBtn = document.getElementById('installAppBtn');
const installModal = document.getElementById('installModal');
const installGuideBody = document.getElementById('installGuideBody');

const isStandaloneApp = window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
if (isStandaloneApp && installAppBtn) installAppBtn.classList.add('hidden');

window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstallPrompt = e; });
window.addEventListener('appinstalled', () => { deferredInstallPrompt = null; installAppBtn?.classList.add('hidden'); });

const closeInstallModal = () => {
  installModal?.classList.add('hidden');
  installModal?.classList.remove('flex');
};
document.getElementById('closeInstallModalBtn')?.addEventListener('click', closeInstallModal);
document.getElementById('installModalOkBtn')?.addEventListener('click', closeInstallModal);

installAppBtn?.addEventListener('click', async () => {
  if (deferredInstallPrompt) {
    deferredInstallPrompt.prompt();
    try { await deferredInstallPrompt.userChoice; } catch {}
    deferredInstallPrompt = null;
    return;
  }
  const zh = currentLang === 'zh';
  const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent);
  if (installGuideBody) {
    installGuideBody.innerHTML = isIOS
      ? (zh ? '<p>点 Safari 底部<strong>「分享」</strong> → <strong>「添加到主屏幕」</strong>即可变成全屏独立 App。</p>' : '<p>Tap Safari <strong>Share</strong> → <strong>Add to Home Screen</strong> for full-screen app mode.</p>')
      : (zh ? '<p>点浏览器地址栏右侧<strong>「安装」</strong>图标（或 Mac Safari <strong>文件 → 添加到程序坞</strong>）即可安装成独立 App。</p>' : '<p>Click the <strong>Install</strong> icon in the address bar (or Mac Safari <strong>File → Add to Dock</strong>).</p>');
  }
  installModal?.classList.remove('hidden');
  installModal?.classList.add('flex');
});
