// VocoFix 2.0 — 声乐练习室核心交互引擎（丝绸声波 + HPS+YIN + 4维声乐诊断 + 61半音对照重算 + 5合1练声工具 + PWA）
import { detectPitchYIN, medianFilterMidi } from './yin-pitch.js?v=13';
import { buildLocalCoachReport } from './coach-engine.js?v=102';
import {
  saveDiagnosisHistory, stopHistoryAudio,
  renderHistoryList,
  classifyVoiceType,
  initWarmupsUI,
  openWarmupModalById,
  initMetronome,
} from './suno-features.js?v=121';
import { initVolocoStudio } from './voloco-studio.js?v=121';
import { initPianoKeyboard, stdMidiToVocalLabel } from './piano-keyboard.js?v=121';
import { FULL_I18N } from './i18n.js?v=121';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const LEAD_FORWARD_ENDPOINT = 'https://formsubmit.co/ajax/x573447800@gmail.com';

let volocoCtrl = null;
let pianoCtrl = null;
let metroCtrl = null;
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
  const name = NOTE_NAMES[((rounded % 12) + 12) % 12];
  const octave = Math.floor(rounded / 12) - 1;
  const cents = Math.round((midiFloat - rounded) * 100);
  return { note: `${name}${octave}`, cents, rounded };
}

function applyThemeUI() {
  const isLight = currentTheme === 'light';
  document.documentElement.classList.toggle('theme-light', isLight);
  document.documentElement.classList.toggle('dark', !isLight);
  const metaTheme = document.getElementById('metaThemeColor');
  if (metaTheme) metaTheme.setAttribute('content', isLight ? '#faf8ff' : '#100e20');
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

// ======================== 61 半音对照音 & 音高仪目标音下拉框 ========================
const goalSelect = document.getElementById('goalNoteSelect');
const playGoalBtn = document.getElementById('playGoalBtn');
const tunerTargetSelect = document.getElementById('tunerTargetSelect');
const tunerPlayRefBtn = document.getElementById('tunerPlayRefBtn');
const tunerPlayRefText = document.getElementById('tunerPlayRefText');

function populateGoalSelect() {
  const zh = currentLang === 'zh';
  const noteOpts = [];
  for (let m = 36; m <= 96; m++) {
    const label = midiToNoteName(m).note;
    const hz = midiToFreq(m).toFixed(1);
    noteOpts.push(`<option value="${m}">${label} · ${hz} Hz</option>`);
  }
  const shared = noteOpts.join('');

  if (goalSelect) {
    const prev = goalSelect.value || 'auto';
    goalSelect.innerHTML = `<option value="auto">${zh ? '旋律 · 就近比对' : 'Melody · Nearest Note'}</option>${shared}`;
    goalSelect.value = prev;
    playGoalBtn?.classList.toggle('hidden', goalSelect.value === 'auto');
  }

  // 音高检测下拉框严格对齐参考站：C1 (36) 到 D4 (74)（中央 C = C3 261.63 Hz，A3 = 440.00 Hz）
  if (tunerTargetSelect) {
    const prevT = tunerTargetSelect.value || 'auto';
    const vocalOpts = [];
    for (let m = 36; m <= 74; m++) {
      vocalOpts.push(`<option value="${m}">${stdMidiToVocalLabel(m)} · ${midiToFreq(m).toFixed(2)} Hz</option>`);
    }
    tunerTargetSelect.innerHTML = `<option value="auto">${zh ? '自动 · 最近的音' : 'Auto · Nearest Note'}</option>${vocalOpts.join('')}`;
    tunerTargetSelect.value = prevT;
    syncTunerRefLabel();
  }
}

function syncTunerRefLabel() {
  if (!tunerPlayRefText) return;
  const zh = currentLang === 'zh';
  const val = tunerTargetSelect?.value || 'auto';
  const targetMidi = val !== 'auto' && Number.isFinite(Number(val)) ? Number(val) : 69; // 默认 A3 · 440.00 Hz
  const n = stdMidiToVocalLabel(targetMidi);
  const hz = midiToFreq(targetMidi).toFixed(2);
  tunerPlayRefText.textContent = zh ? `听 ${n} · ${hz} Hz` : `Play ${n} · ${hz} Hz`;
}

tunerTargetSelect?.addEventListener('change', syncTunerRefLabel);
tunerPlayRefBtn?.addEventListener('click', () => {
  const val = tunerTargetSelect?.value || 'auto';
  const targetMidi = val !== 'auto' && Number.isFinite(Number(val)) ? Number(val) : 69;
  playReferenceTone(midiToFreq(targetMidi), 1.25);
});

async function playReferenceTone(freq, durSec = 1.1) {
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state !== 'running') {
    try { await ctx.resume(); } catch {}
  }
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const osc2 = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = 'sine';
  osc2.type = 'triangle';
  osc.frequency.value = freq;
  osc2.frequency.value = freq * 2;
  const g2 = ctx.createGain();
  g2.gain.value = 0.16;
  g.gain.setValueAtTime(0.001, now);
  g.gain.linearRampToValueAtTime(0.38, now + 0.03);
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
  if (lastPitchHistory.length) renderNoteAuditTable(lastPitchHistory);
});

playGoalBtn?.addEventListener('click', () => {
  const m = Number(goalSelect?.value);
  if (Number.isFinite(m)) playReferenceTone(midiToFreq(m), 1.2);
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
      ? '唱一段，<span class="mint-gradient-text">发现你的声音问题</span>'
      : 'Sing a Phrase, <span class="mint-gradient-text">See Your Voice</span>';
  }

  const map = {
    reportTitleLabel: isZh ? '完整声音诊断报告' : 'Complete Vocal Diagnostic Report',
    reportUnitLabel: isZh ? '/ 100 分' : '/ 100',
    lblPitch: isZh ? '音准' : 'Pitch',
    lblThroat: isZh ? '喉位放松' : 'Throat',
    lblBreath: isZh ? '气息支撑' : 'Breath',
    lblBlend: isZh ? '换声衔接' : 'Blend',
    reportDrillHeading: isZh ? '下一步怎么练 · 专属 2 分钟急救处方' : 'Next Step · Your 2-Minute Fix Drill',
  };
  Object.entries(map).forEach(([id, txt]) => {
    const el = document.getElementById(id);
    if (el) el.textContent = txt;
  });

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
  if (hasRenderedReport && lastMetrics) {
    const refreshed = buildLocalCoachReport(lastMetrics, currentLang);
    renderReport(refreshed, null, '__demo__', lastPitchHistory, false);
  } else if (lastPitchHistory.length) {
    renderNoteAuditTable(lastPitchHistory);
  }
}

document.getElementById('langToggleBtn')?.addEventListener('click', () => {
  currentLang = currentLang === 'zh' ? 'en' : 'zh';
  localStorage.setItem('vc_lang', currentLang);
  updateInstallLabel();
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
    const lines = 18;
    const spectrum = g.createLinearGradient(0,0,w,0);
    const colors = isLight ? ['#00899e','#3869ea','#8044de','#df3586','#ea7330'] : ['#42dfeb','#669bff','#af84ff','#ff6eaf','#ffad61'];
    colors.forEach((color,i)=>spectrum.addColorStop(i/4,color));
    const midY = h / 2;

    for (let l = 0; l < lines; l++) {
      const ratio = l / (lines - 1);
      g.strokeStyle = spectrum;
      g.lineWidth = l === 8 ? 2.1 : 1.2;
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

function extractMetricsFromHistory(history, durationSec) {
  const valid = history.filter((p) => p.midi > 0);
  if (valid.length < 5) return null;

  const steady = [];
  for (let i = 1; i < valid.length - 1; i++) {
    if (Math.abs(valid[i].midi - valid[i - 1].midi) <= 1.2 && Math.abs(valid[i].midi - valid[i + 1].midi) <= 1.2) {
      steady.push(valid[i]);
    }
  }
  const pool = steady.length >= 3 ? steady : valid;
  const midis = pool.map((p) => p.midi);
  const minM = Math.min(...midis);
  const maxM = Math.max(...midis);

  const avgCents = Math.round(pool.reduce((s, p) => s + p.cents, 0) / pool.length);
  const absAvgCents = Math.round(pool.reduce((s, p) => s + Math.abs(p.cents), 0) / pool.length);
  const variance = pool.reduce((s, p) => s + Math.pow(p.cents - avgCents, 2), 0) / pool.length;
  const pitchStdCents = Math.round(Math.sqrt(variance));

  const flatCount = pool.filter((p) => p.cents < -15).length;
  const offPitchCount = pool.filter((p) => Math.abs(p.cents) > 15).length;
  const flatRatio = Number((flatCount / pool.length).toFixed(2));
  const offPitchRatio = Number((offPitchCount / pool.length).toFixed(2));

  // 找偏差最大时间戳
  let pitchPeak = pool[0];
  for (const p of pool) {
    if (Math.abs(p.cents) > Math.abs(pitchPeak.cents)) pitchPeak = p;
  }

  // 高音区紧张指标 + 最高音附近峰值时间戳
  const highThreshold = Math.max(60, maxM - 4);
  const highNotes = pool.filter((p) => p.midi >= highThreshold);
  const highStrain = highNotes.length
    ? Number(Math.min(0.92, (highNotes.filter((p) => Math.abs(p.cents) > 16).length / highNotes.length) * 0.9).toFixed(2))
    : Number((offPitchRatio * 0.5).toFixed(2));
  let strainPeak = highNotes[0] || pool[Math.floor(pool.length * 0.5)];
  for (const p of highNotes) {
    if (Math.abs(p.cents) > Math.abs(strainPeak.cents)) strainPeak = p;
  }

  // 气息支撑（前后半段平均 RMS 衰减率）+ 峰值 dBFS
  const maxRms = Math.max(0.0001, ...history.map((p) => p.rms || 0));
  const peakDbfs = Number(Math.max(-48, Math.min(-0.5, 20 * Math.log10(maxRms))).toFixed(1));
  const voicedRatio = Math.min(100, Math.round((valid.length / Math.max(1, history.length)) * 100));

  const half = Math.floor(pool.length / 2);
  const firstHalfRms = pool.slice(0, half).reduce((s, p) => s + p.rms, 0) / Math.max(1, half) || 0.05;
  const secondHalfRms = pool.slice(half).reduce((s, p) => s + p.rms, 0) / Math.max(1, pool.length - half) || 0.05;
  const breathDrop = Number(Math.max(0.05, Math.min(0.88, Math.max(0, 1 - secondHalfRms / (firstHalfRms + 0.001)))).toFixed(2));
  const breathPeakSec = pool[Math.min(pool.length - 1, Math.floor(pool.length * 0.78))]?.t ?? durationSec * 0.78;

  // 换声区突变检测
  let erraticJumps = 0;
  let passaggioPeakSec = durationSec * 0.6;
  let maxJump = 0;
  for (let i = 1; i < pool.length; i++) {
    const jump = Math.abs(pool[i].midi - pool[i - 1].midi);
    if (jump > 6 && Math.abs(pool[i].cents) > 18) {
      erraticJumps++;
      if (jump > maxJump) {
        maxJump = jump;
        passaggioPeakSec = pool[i].t;
      }
    }
  }
  const passaggioJump = Number(Math.min(0.9, (erraticJumps / pool.length) * 4).toFixed(2));

  return {
    durationSec: Math.max(3, Number(durationSec.toFixed(1))),
    validFrames: pool.length,
    minNote: midiToNoteName(minM).note,
    maxNote: midiToNoteName(maxM).note,
    avgCents,
    absAvgCents,
    pitchStdCents,
    voicedRatio,
    peakDbfs,
    flatRatio,
    offPitchRatio,
    highStrain,
    breathDrop,
    passaggioJump,
    pitchPeakSec: pitchPeak?.t ?? durationSec * 0.3,
    strainPeakSec: strainPeak?.t ?? durationSec * 0.45,
    passaggioPeakSec,
    breathPeakSec,
  };
}

// ======================== 报告双曲线图（薄荷绿音高 + 灰音量包络 + 问题红区高亮） ========================
function drawReportDualChart(history, hotspots = []) {
  const c = els.reportDualCanvas;
  if (!c || !history.length) return;
  const g = c.getContext('2d');
  const w = c.width;
  const h = c.height;
  const isLight = document.documentElement.classList.contains('theme-light');
  g.clearRect(0, 0, w, h);

  const padL = 44;
  const padR = 14;
  const padT = 18;
  const padB = 24;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const valid = history.filter((p) => p.midi > 0);
  const maxT = Math.max(3, history[history.length - 1]?.t || 10);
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
    const absC = Math.abs(b.cents);
    g.strokeStyle = absC <= 18 ? (isLight ? '#0D9488' : '#61EFCA') : absC <= 32 ? '#F59E0B' : '#FB7185';
    g.beginPath();
    g.moveTo(xOf(a.t), yOfMidi(a.midi));
    g.lineTo(xOf(b.t), yOfMidi(b.midi));
    g.stroke();
  }
}

// ======================== 精准跳转回放（供问题卡片与逐音核对共用） ========================
function seekAndPlayReportAudio(sec) {
  const player = els.reportAudioPlayer;
  if (!player || !player.src) return;
  try {
    player.currentTime = Math.max(0, Number(sec) || 0);
    player.play().catch(() => {});
  } catch {}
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
      const ghz = midiToFreq(goalMidi).toFixed(1);
      els.auditSubtitle.textContent = zh
        ? `当前对照音：${gn} (${ghz} Hz) — 全表已按该目标音实时重算音分偏差`
        : `Target Reference: ${gn} (${ghz} Hz) — All rows recalculated live against this note`;
    } else {
      els.auditSubtitle.textContent = zh
        ? '当前模式：旋律就近半音比对（切换上方「对照音」可立即重算）'
        : 'Mode: Nearest semitone comparison (change Reference Pitch above to recalculate live)';
    }
  }

  const maxT = history[history.length - 1]?.t || 0;
  const rows = [];
  for (let sec = 0; sec <= Math.floor(maxT); sec += 1) {
    const slice = history.filter((p) => p.midi > 0 && p.t >= sec && p.t < sec + 1);
    if (!slice.length) continue;
    const avgMidi = slice.reduce((s, p) => s + p.midi, 0) / slice.length;
    const freq = midiToFreq(avgMidi);
    const noteObj = midiToNoteName(avgMidi);
    const cents = isFixedGoal ? Math.round((avgMidi - goalMidi) * 100) : noteObj.cents;
    const absC = Math.abs(cents);
    let badgeHtml = '';
    if (absC <= 12) {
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
          <button type="button" data-seek-sec="${sec}" class="audit-replay-btn px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-[#61EFCA]/20 text-zinc-200 hover:text-[#61EFCA] text-[11px] font-medium transition cursor-pointer">
            ▶ ${zh ? '从这里回听' : 'Replay'}
          </button>
        </div>
      </div>`);
  }

  container.innerHTML = rows.length
    ? rows.join('')
    : `<div class="py-4 text-center text-xs text-zinc-500">${zh ? '未提取到可核对的稳定音高段。' : 'No steady pitched frames detected.'}</div>`;

  container.querySelectorAll('.audit-replay-btn').forEach((btn) => {
    btn.addEventListener('click', () => seekAndPlayReportAudio(Number(btn.getAttribute('data-seek-sec'))));
  });
}

// ======================== 渲染完整 4 维报告 ========================
let hasRenderedReport = false;

function renderReport(report, audioBlob = null, clipTitle = '', historySnapshot = [], shouldScroll = true) {
  hasRenderedReport = true;
  lastReport = report;
  lastPitchHistory = historySnapshot.slice();

  els.reportSection.classList.remove('hidden');
  const modeStr = String(report.mode || '');
  const modelMatch = modeStr.match(/\(([^)]+)\)/);
  els.engineBadge.textContent = modeStr.startsWith('gemini')
    ? (modelMatch ? `Gemini AI · ${modelMatch[1]}` : 'Gemini Audio AI')
    : (currentLang === 'zh' ? 'VocoFix 4D 声学引擎' : 'VocoFix 4D Acoustic Engine');

  els.overallScore.textContent = report.overallScore;
  els.vocalRange.textContent = report.vocalRange || '--';
  els.avgCents.textContent = `${report.avgCents > 0 ? '+' : ''}${report.avgCents}¢`;
  els.statVoicedRatio.textContent = `${report.acousticStats?.voicedRatio ?? 88}%`;
  els.statPeakDb.textContent = `${report.acousticStats?.peakDbfs ?? -14.0} dBFS`;

  els.scorePitch.textContent = report.scores.pitchAccuracy;
  els.scoreThroat.textContent = report.scores.throatRelaxation;
  els.scoreBreath.textContent = report.scores.breathSupport;
  els.scoreBlend.textContent = report.scores.registerBlend;
  els.coachSummary.textContent = report.coachSummary;

  if (audioBlob && els.reportAudioPlayer && els.reportAudioWrap) {
    if (lastAudioUrl) URL.revokeObjectURL(lastAudioUrl);
    lastAudioUrl = URL.createObjectURL(audioBlob);
    els.reportAudioPlayer.src = lastAudioUrl;
    els.reportAudioWrap.classList.remove('hidden');
    // 同步无缝载入「练声工具 → 人声效果」，切过去直接一键试听棚录混响
    if (volocoCtrl?.loadExternalVocal) {
      const fxLabel = clipTitle === '__demo__'
        ? (currentLang === 'zh' ? '示例人声 (8.0秒)' : 'Demo Vocal (8.0s)')
        : (clipTitle || (currentLang === 'zh' ? '最近一次声音分析' : 'Latest Analysis'));
      volocoCtrl.loadExternalVocal(audioBlob, fxLabel);
    }
  }

  const zh = currentLang === 'zh';
  els.issuesGrid.innerHTML = (report.issues || [])
    .map(
      (issue) => `
      <div class="studio-card rounded-2xl p-5 border-l-4 border-l-rose-400 space-y-2">
        <div class="flex items-center justify-between gap-2">
          <span class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-rose-500/15 text-rose-300 border border-rose-500/30">${issue.badge}</span>
          <button type="button" data-seek-sec="${issue.timestampSec ?? 0}" class="issue-replay-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#61EFCA]/12 hover:bg-[#61EFCA]/25 text-[#61EFCA] font-mono text-[11px] font-semibold transition cursor-pointer">
            ▶ ${zh ? `跳至 ${issue.timestamp} 回听` : `Play ${issue.timestamp}`}
          </button>
        </div>
        <h4 class="font-bold text-sm text-white">${issue.title}</h4>
        <p class="text-xs text-zinc-400 leading-relaxed">${issue.why}</p>
      </div>`
    )
    .join('');

  els.issuesGrid.querySelectorAll('.issue-replay-btn').forEach((btn) => {
    btn.addEventListener('click', () => seekAndPlayReportAudio(Number(btn.getAttribute('data-seek-sec'))));
  });

  els.drillName.textContent = report.primaryDrill.name;
  els.drillSteps.innerHTML = report.primaryDrill.steps.map((s) => `<li class="leading-relaxed">${s}</li>`).join('');

  if (els.jumpDrillBtn) {
    els.jumpDrillBtn.onclick = () => {
      switchMode('warmups');
      const drillId = report.primaryDrill?.id || 'wakeup';
      openWarmupModalById(drillId, true);
    };
  }

  drawReportDualChart(lastPitchHistory, report.hotspots || []);
  renderNoteAuditTable(lastPitchHistory);

  // 保存到 IndexedDB 历史库（试听示例与语言刷新不重复入库，录音与上传永久入库）
  if (clipTitle !== '__demo__') {
    saveDiagnosisHistory(report, audioBlob, clipTitle);
  }
  if (shouldScroll) {
    els.reportSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

async function runDiagnosis({ metrics, audioBase64 = null, mimeType = null, source = 'mic', audioBlob = null, clipTitle = '', historySnapshot = [] }) {
  lastMetrics = metrics;
  els.statusText.textContent =
    currentLang === 'zh'
      ? '正在分析音准、喉位放松度、气息支撑与换声衔接…'
      : 'Analyzing pitch, throat relaxation, breath support & passaggio...';

  // 公网纯静态环境直接秒出 4D 声学报告；本地有 server.js 时优先尝试后端 Gemini 听音
  const isLocalServer = location.hostname === '127.0.0.1' || location.hostname === 'localhost';
  if (isLocalServer && source !== 'demo_clip') {
    try {
      const resp = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ metrics, audioBase64, mimeType, source, lang: currentLang }),
      });
      if (resp.ok) {
        const data = await resp.json();
        if (data.ok && data.report) {
          // 补齐 4D 曲线热点与声学硬指标
          const enriched = buildLocalCoachReport(metrics, currentLang);
          data.report.acousticStats = enriched.acousticStats;
          data.report.hotspots = enriched.hotspots;
          renderReport(data.report, audioBlob, clipTitle, historySnapshot);
          els.statusText.textContent = currentLang === 'zh' ? '报告已生成' : 'Report Ready';
          return;
        }
      }
    } catch {}
  }

  const localReport = buildLocalCoachReport(metrics, currentLang);
  renderReport(localReport, audioBlob, clipTitle, historySnapshot);
  els.statusText.textContent = currentLang === 'zh' ? '报告已生成' : 'Report Ready';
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
let startTime = 0;

async function startRecording() {
  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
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
        const { note, cents } = midiToNoteName(midi);
        els.liveNote.textContent = note;
        els.liveCents.textContent = `${cents > 0 ? '+' : ''}${cents}¢`;
        els.liveCents.className =
          Math.abs(cents) <= 15 ? 'text-[#61EFCA] font-bold' : Math.abs(cents) <= 30 ? 'text-amber-400 font-bold' : 'text-rose-400 font-bold';
        if (els.livePitchOverlay) els.livePitchOverlay.textContent = `${note} · ${freq.toFixed(1)} Hz · ${cents >= 0 ? '+' : ''}${cents}¢`;
        pitchHistory.push({ midi, cents, rms, t: (Date.now() - startTime) / 1000 });
      } else {
        rawMidiWindow = [];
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
    if (blob.size < 500) {
      els.statusText.textContent = currentLang === 'zh' ? '未检测到有效声音，请靠近麦克风重试。' : 'No audio captured. Try again.';
      return;
    }
    metrics = {
      durationSec: Math.max(2, Math.round(durationSec)),
      validFrames: 12,
      minNote: 'C3',
      maxNote: 'C4',
      avgCents: -6,
      absAvgCents: 12,
      pitchStdCents: 10,
      voicedRatio: 70,
      peakDbfs: -18,
      flatRatio: 0.15,
      offPitchRatio: 0.18,
      highStrain: 0.2,
      breathDrop: 0.25,
      passaggioJump: 0.1,
    };
  }
  const micTitle = currentLang === 'zh' ? '麦克风清唱录音' : 'Mic Vocal Recording';
  await runDiagnosis({ metrics, audioBase64, mimeType: blob.type, source: 'mic', audioBlob: blob, clipTitle: micTitle, historySnapshot: pitchHistory });
}

els.recordBtn?.addEventListener('click', () => {
  if (isRecording) stopRecording();
  else startRecording();
});

// ======================== 上传音频解码分析 ========================
async function analyzeArrayBuffer(arrayBuf, blob, clipTitle, source = 'upload') {
  const decodeCtx = new (window.AudioContext || window.webkitAudioContext)();
  const audioBuf = await decodeCtx.decodeAudioData(arrayBuf.slice(0));
  const channel = audioBuf.getChannelData(0);
  const sampleRate = audioBuf.sampleRate;
  const step = Math.floor(sampleRate * 0.08);
  const frameSize = 4096;

  pitchHistory = [];
  const win = [];
  for (let i = 0; i + frameSize < channel.length && pitchHistory.length < 360; i += step) {
    const slice = channel.slice(i, i + frameSize);
    const { freq, rms } = detectVocalFrame(slice, sampleRate);
    if (freq > 0) {
      const rawMidi = freqToMidi(freq);
      win.push(rawMidi);
      if (win.length > 5) win.shift();
      const midi = medianFilterMidi(win);
      const { cents } = midiToNoteName(midi);
      pitchHistory.push({ midi, cents, rms, t: i / sampleRate });
    } else {
      win.length = 0;
      pitchHistory.push({ midi: -1, cents: 0, rms, t: i / sampleRate });
    }
  }
  decodeCtx.close();

  const metrics = extractMetricsFromHistory(pitchHistory, audioBuf.duration) || {
    durationSec: Math.max(3, Math.round(audioBuf.duration)),
    validFrames: 12,
    minNote: 'C3',
    maxNote: 'C4',
    avgCents: -8,
    absAvgCents: 14,
    pitchStdCents: 11,
    voicedRatio: 72,
    peakDbfs: -16,
    flatRatio: 0.2,
    offPitchRatio: 0.2,
    highStrain: 0.25,
    breathDrop: 0.25,
    passaggioJump: 0.15,
  };
  els.timerDisplay.textContent = `00:${String(Math.min(59, Math.round(audioBuf.duration))).padStart(2, '0')}`;
  const validLast = [...pitchHistory].reverse().find((p) => p.midi > 0);
  if (validLast) {
    const n = midiToNoteName(validLast.midi);
    els.liveNote.textContent = n.note;
    els.liveCents.textContent = `${n.cents >= 0 ? '+' : ''}${n.cents}¢`;
  }
  const audioBase64 = blob.size < 8 * 1024 * 1024 && source !== 'demo_clip' ? await blobToBase64(blob) : null;
  await runDiagnosis({ metrics, audioBase64, mimeType: blob.type, source, audioBlob: blob, clipTitle, historySnapshot: pitchHistory });
}

els.fileInput?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    els.statusText.textContent = currentLang === 'zh' ? `正在解码「${file.name}」并提取声学特征…` : `Analyzing "${file.name}"...`;
    const arrayBuf = await file.arrayBuffer();
    const savedBlob = new Blob([arrayBuf], { type: file.type || 'audio/mpeg' });
    const cleanName = file.name.replace(/\.[^.]+$/, '');
    await analyzeArrayBuffer(arrayBuf, savedBlob, cleanName, 'upload');
  } catch (err) {
    els.statusText.textContent = currentLang === 'zh' ? `无法解码该音频：${err.message}` : `Decode error: ${err.message}`;
  } finally {
    e.target.value = '';
  }
});

// ======================== 「试听示例」真实合成 8 秒带起伏人声示范 WAV ========================
function buildSampleVocalWav() {
  const sr = 22050;
  // 模拟真实人声乐句：中音稳准，高音 G4 略偏低 -26¢ 且尾段气息略衰减
  const phrases = [
    { midi: 60.0, dur: 1.0, vol: 0.42 }, // C4
    { midi: 62.0, dur: 1.0, vol: 0.45 }, // D4
    { midi: 64.0, dur: 1.0, vol: 0.48 }, // E4
    { midi: 67.0 - 0.28, dur: 1.4, vol: 0.44 }, // G4 偏低 -28¢ 模拟高音吃力
    { midi: 69.0 - 0.24, dur: 1.2, vol: 0.36 }, // A4 略紧
    { midi: 64.0 - 0.08, dur: 1.1, vol: 0.30 }, // E4
    { midi: 60.0 - 0.14, dur: 1.3, vol: 0.22 }, // C4 尾音气弱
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
  els.statusText.textContent = currentLang === 'zh' ? '正在生成示例人声并运行完整 4 维分析…' : 'Running full 4D analysis on demo vocal...';
  const { arrayBuf, blob } = buildSampleVocalWav();
  await analyzeArrayBuffer(arrayBuf, blob, '__demo__', 'demo_clip');
});

// ======================== 440Hz 音叉 ========================
let refOscCtx = null;
let refOsc = null;
els.refToneBtn?.addEventListener('click', async () => {
  if (refOsc) {
    refOsc.stop();
    refOscCtx.close();
    refOsc = null;
    refOscCtx = null;
    els.refToneBtn.textContent = currentLang === 'zh' ? '440Hz 标准音 A4' : '440Hz A4 Fork';
    return;
  }
  refOscCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (refOscCtx.state !== 'running') {
    try { await refOscCtx.resume(); } catch {}
  }
  refOsc = refOscCtx.createOscillator();
  const gain = refOscCtx.createGain();
  refOsc.type = 'sine';
  refOsc.frequency.value = 440.0;
  gain.gain.value = 0.28;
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
        _subject: `VocoFix New Founding Lead: ${email}`,
        _captcha: 'false',
        email,
        vocal_goal: goal || '(not specified)',
        plan: '$9.9/mo ($4.95/mo Founding / $59.99/yr)',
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

// ======================== 顶栏 4 Tab + 练声工具 5 大子模块切换 ========================
const navigation = document.getElementById('primaryNav');
const railToggle = document.getElementById('toggleRail');
function updateRail() {
  const mini = document.documentElement.classList.contains('rail-mini');
  const zh = currentLang === 'zh';
  railToggle.title = zh ? (mini?'展开侧栏':'收起侧栏') : (mini?'Expand sidebar':'Collapse sidebar');
  railToggle.setAttribute('aria-label',railToggle.title);
  railToggle.setAttribute('aria-expanded',String(!mini));
  navigation.querySelectorAll('.nav-btn').forEach(btn=>{
    const fullLabel=btn.querySelector('[data-i18n]').textContent.trim();
    let shortLabel=btn.querySelector('.mobile-label');
    if(!shortLabel) {
      shortLabel=document.createElement('span');
      shortLabel.className='mobile-label';
      shortLabel.setAttribute('aria-hidden','true');
      btn.append(shortLabel);
    }
    shortLabel.textContent=zh ? (btn.dataset.view==='studio'?'人声特效':fullLabel)
      : ({diag:'Analyze',tools:'Tools',warmups:'Drills',studio:'Studio',history:'History'})[btn.dataset.view];
    if(mini) btn.title=fullLabel;
    else btn.removeAttribute('title');
  });
}
document.documentElement.classList.toggle('rail-mini',localStorage.getItem('vc_mini')==='1');
railToggle.onclick = () => {
  const mini=document.documentElement.classList.toggle('rail-mini');
  localStorage.setItem('vc_mini',mini?'1':'0');
  updateRail();
  window.dispatchEvent(new Event('resize'));
};
updateRail();
document.getElementById('langToggleBtn').addEventListener('click',updateRail);
document.getElementById('recentItems').addEventListener('click', e=>{
  const btn=e.target.closest('button[data-record]');
  if(!btn) return;
  switchMode('history');
  const play=Array.from(document.querySelectorAll('#historyList [data-play-id]')).find(el=>el.dataset.playId===btn.dataset.record);
  const card=play?.closest('.history-dark-card');
  if(card) {
    card.classList.add('recent-focus');
    card.tabIndex=-1;
    card.focus({preventScroll:true});
    card.scrollIntoView({block:'center'});
  }
});
function switchMode(mode) {
  stopHistoryAudio();
  window.scrollTo(0,0);
  if (mode !== 'diag' || location.hash) {
    const hash = mode === 'diag' ? '' : '#' + mode;
    window.history.replaceState(null,'',location.pathname+location.search+hash);
  }
  if (isRecording) stopRecording();
  if (tunerActive) stopTuner();
  if (volocoCtrl) volocoCtrl.stopAll();
  if (pianoCtrl) pianoCtrl.stopAll();
  if (metroCtrl) metroCtrl.stop();

  const panels = {
    diag: document.getElementById('diagPanel'),
    warmups: document.getElementById('warmupsPanel'),
    tools: document.getElementById('toolsPanel'),
    history: document.getElementById('historyPanel'),
    studio: document.getElementById('studioPanel'),
  };
  Object.entries(panels).forEach(([k, el]) => {
    if (!el) return;
    el.classList.toggle('hidden', k !== mode);
  });

  if (mode === 'history') renderHistoryList();

  document.querySelectorAll('.nav-btn').forEach((btn) => {
    const active = btn.dataset.view === mode;
    btn.classList.toggle('top-tab-active', active);
    if(active) btn.setAttribute('aria-current','page');
    else btn.removeAttribute('aria-current');
  });
}

function switchSubTool(sub) {
  if (tunerActive) stopTuner();
  if (volocoCtrl) volocoCtrl.stopAll();
  if (pianoCtrl) pianoCtrl.stopAll();
  if (metroCtrl) metroCtrl.stop();

  const subs = {
    pitch: document.getElementById('pitchPanel'),
    keyboard: document.getElementById('keyboardPanel'),
    metro: document.getElementById('metroPanel'),
    scales: document.getElementById('scalesPanel'),
  };
  Object.entries(subs).forEach(([k, el]) => {
    if (!el) return;
    el.classList.toggle('hidden', k !== sub);
  });

  document.querySelectorAll('.subtool-btn').forEach((btn) => {
    const active = btn.getAttribute('data-subtool') === sub;
    btn.classList.toggle('sub-pill-active', active);
    btn.classList.toggle('bg-white/[0.03]', !active);
    btn.classList.toggle('text-zinc-300', !active);
  });
}

document.querySelectorAll('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => switchMode(btn.getAttribute('data-view')));
});
document.getElementById('brandHomeBtn')?.addEventListener('click', () => switchMode('diag'));
document.querySelectorAll('.subtool-btn').forEach((btn) => {
  btn.addEventListener('click', () => switchSubTool(btn.getAttribute('data-subtool')));
});
document.getElementById('warmupsToScalesBtn')?.addEventListener('click', () => {
  switchMode('tools');
  switchSubTool('scales');
});
document.getElementById('kbToScalesBtn')?.addEventListener('click', () => {
  switchSubTool('scales');
});
document.getElementById('tunerGoDiagBtn')?.addEventListener('click', () => {
  const val = tunerTargetSelect?.value || 'auto';
  if (goalSelect) {
    goalSelect.value = val;
    playGoalBtn?.classList.toggle('hidden', val === 'auto');
  }
  switchMode('diag');
});

// ======================== 音高检测合一检测器（实时音高 + 61半音目标比对 + 自动音域声部匹配） ========================
let tunerActive = false;
let tunerAudioCtx = null;
let tunerAnalyser = null;
let tunerStream = null;
let tunerRafId = null;
let tunerWindow = [];
let detectedNotes = [];
let pendingNote = null;
let tunerMinMidi = Infinity;
let tunerMaxMidi = -Infinity;

const tunerSpanText = document.getElementById('tunerSpanText');
const tunerToggleText = document.getElementById('tunerToggleText');

function renderDetectedNotes() {
  if (!tunerSpanText) return;
  if (!Number.isFinite(tunerMinMidi) || !Number.isFinite(tunerMaxMidi)) {
    tunerSpanText.textContent = '';
    return;
  }
  const zh = currentLang === 'zh';
  const lo = stdMidiToVocalLabel(tunerMinMidi);
  const hi = stdMidiToVocalLabel(tunerMaxMidi);
  const octs = ((tunerMaxMidi - tunerMinMidi) / 12).toFixed(1);
  const match = tunerMaxMidi > tunerMinMidi ? classifyVoiceType(tunerMinMidi, tunerMaxMidi) : null;
  tunerSpanText.textContent = match
    ? (zh ? `已测音域 ${lo} – ${hi}（${octs} 八度 · ${match.type}）` : `Detected Range ${lo} – ${hi} (${octs} oct · ${match.type})`)
    : (zh ? `已测音域 ${lo} – ${hi}` : `Detected Range ${lo} – ${hi}`);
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
    if (tunerToggleText) tunerToggleText.textContent = currentLang === 'zh' ? '停止检测' : 'Stop Detection';
    els.tunerStatus.textContent = currentLang === 'zh' ? '正在监听… 唱一个长音，观察指针是否靠近中线。' : 'Listening... Hold a note and watch the needle center on 0.';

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
        const { cents: nearestCents, rounded } = midiToNoteName(midi);
        const vocalLabel = stdMidiToVocalLabel(rounded);

        const tVal = tunerTargetSelect?.value || 'auto';
        const fixedTarget = tVal !== 'auto' && Number.isFinite(Number(tVal)) ? Number(tVal) : null;
        const cents = fixedTarget !== null ? Math.round((midi - fixedTarget) * 100) : nearestCents;

        els.tunerBigNote.textContent = vocalLabel;
        els.tunerFreq.textContent = `${stableFreq.toFixed(2)} Hz`;
        const clamped = Math.max(-50, Math.min(50, cents));
        const pct = Math.max(4, Math.min(96, 50 + (clamped / 50) * 46));
        els.tunerNeedle.style.left = `${pct}%`;

        const zh = currentLang === 'zh';
        if (Math.abs(cents) <= 12) {
          els.tunerStatus.textContent = zh ? `音准居中（${cents >= 0 ? '+' : ''}${cents} 音分）` : `Centered (${cents >= 0 ? '+' : ''}${cents}¢)`;
        } else if (cents < -12) {
          els.tunerStatus.textContent = zh ? `偏低 ${Math.abs(cents)} 音分` : `Flat ${cents}¢`;
        } else {
          els.tunerStatus.textContent = zh ? `偏高 +${cents} 音分` : `Sharp +${cents}¢`;
        }

        const now = Date.now();
        if (!pendingNote || pendingNote.rounded !== rounded) {
          pendingNote = { rounded, startTs: now, committed: false };
        } else if (!pendingNote.committed && now - pendingNote.startTs >= 260) {
          if (rounded < tunerMinMidi) tunerMinMidi = rounded;
          if (rounded > tunerMaxMidi) tunerMaxMidi = rounded;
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
  if (tunerToggleText) tunerToggleText.textContent = currentLang === 'zh' ? '开始检测' : 'Start Detection';
  els.tunerStatus.textContent = currentLang === 'zh' ? '唱一个长音，观察指针是否靠近中线。' : 'Hold a steady note and watch the needle center on 0.';
}

els.tunerToggleBtn?.addEventListener('click', () => (tunerActive ? stopTuner() : startTuner()));

// ======================== 初始化全部子模块 ========================
initWarmupsUI();
metroCtrl = initMetronome();
renderHistoryList();
volocoCtrl = initVolocoStudio();
pianoCtrl = initPianoKeyboard({
  onMatchPitch(stdMidi) {
    if (tunerTargetSelect) {
      tunerTargetSelect.value = String(stdMidi);
      syncTunerRefLabel();
    }
    switchSubTool('pitch');
  },
  onRecordCheckStart(stdMidi) {
    if (goalSelect) {
      goalSelect.value = String(stdMidi);
      playGoalBtn?.classList.toggle('hidden', false);
    }
    switchMode('diag');
  },
});
applyReportLanguageUI();

// ======================== PWA 注册与一键桌面安装 ========================
const build = Number(document.documentElement.dataset.build);
const checkBuild = document.getElementById('checkBuild');
const buildNotice = document.getElementById('buildNotice');
const buildLabel = () => 'VocoFix v' + build + ' · ' + (currentLang==='zh'?'检查更新':'Check for updates');
checkBuild.textContent=buildLabel();
document.getElementById('langToggleBtn').addEventListener('click',()=>checkBuild.textContent=buildLabel());
let registration, lastCheck=0;
if ('serviceWorker' in navigator) {
  registration=navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).catch(()=>null);
}
async function checkVersion(manual=false) {
  if(!manual && Date.now()-lastCheck<60000) return;
  lastCheck=Date.now();
  const zh=currentLang==='zh';
  if(manual) checkBuild.textContent=zh?'检查中…':'Checking…';
  try {
    registration?.then(reg=>reg?.update()).catch(()=>{});
    const url=new URL('./version.json',location.href);
    url.searchParams.set('check',Date.now());
    const res=await fetch(url,{cache:'no-store'});
    if(!res.ok) throw Error();
    const {version}=await res.json();
    if(!Number.isSafeInteger(version)) throw Error();
    if(version>build) {
      buildNotice.textContent=zh?'新版 v'+version+' 已就绪 · 点击更新':'Update to v'+version;
      buildNotice.hidden=false;
      buildNotice.onclick=()=>{
        if(!confirm(zh?'更新将重新加载页面，请先保存未导出的录音和混音。现在更新？':'Save unsaved audio before reloading. Update now?')) return;
        const next=new URL(location.href);
        next.searchParams.set('v',version);
        location.replace(next.href);
      };
    }
    if(manual) checkBuild.textContent='v'+build+' · '+(version>build?(zh?'有新版':'Update available'):(zh?'已是最新':'Up to date'));
  } catch {
    if(manual) checkBuild.textContent=zh?'检查失败 · 重试':'Offline · Retry';
  } finally {
    if(manual) setTimeout(()=>checkBuild.textContent=buildLabel(),4000);
  }
}
checkBuild.onclick=()=>checkVersion(true);
window.addEventListener('pageshow',()=>checkVersion());
window.addEventListener('online',()=>{lastCheck=0;checkVersion();});
document.addEventListener('visibilitychange',()=>{if(!document.hidden) checkVersion();});
checkVersion();
switchSubTool('keyboard');
if (location.hash === '#studio') switchMode('studio');
if (location.hash === '#warmups') switchMode('warmups');
if (location.hash === '#history') switchMode('history');
if (location.hash === '#tools') switchMode('tools');
if (location.hash === '#piano') {
  switchMode('tools');
  switchSubTool('scales');
}

let deferredInstallPrompt = null;
const installAppBtn = document.getElementById('installAppBtn');
const installModal = document.getElementById('installModal');
const installGuideBody = document.getElementById('installGuideBody');

const isStandaloneApp = window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
function updateInstallLabel() {
  document.getElementById('installLabel').textContent = currentLang === 'zh' ? '安装' : 'Install';
}
updateInstallLabel();
installAppBtn.hidden = isStandaloneApp;
const address = document.getElementById('installAddress');
const copyUrl = document.getElementById('copyInstallUrl');
address.value = new URL('./?v=' + document.documentElement.dataset.build, location.href).href;
copyUrl.onclick = async () => {
  try {
    await navigator.clipboard.writeText(address.value);
    copyUrl.textContent = currentLang === 'zh' ? '已复制网址' : 'Link copied';
  } catch {
    address.focus();
    address.select();
    copyUrl.textContent = currentLang === 'zh' ? '网址已选中，请手动复制' : 'Link selected — copy manually';
  }
};
function closeInstallModal() {
  installModal.classList.add('hidden');
  installModal.classList.remove('flex');
}
document.getElementById('closeInstallModalBtn').onclick = closeInstallModal;
document.getElementById('installModalOkBtn').onclick = closeInstallModal;
installModal.addEventListener('keydown', e => { if (e.key === 'Escape') closeInstallModal(); });
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  deferredInstallPrompt = e;
});
window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  installAppBtn.hidden = true;
  closeInstallModal();
});
installAppBtn.addEventListener('click', async () => {
  const promptEvent = deferredInstallPrompt;
  if (promptEvent) {
    deferredInstallPrompt = null;
    try {
      await promptEvent.prompt();
      await promptEvent.userChoice;
      return;
    } catch { /* Offer manual installation if the browser rejects the prompt. */ }
  }
  const zh = currentLang === 'zh';
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const android = /Android/i.test(ua);
  const mac = /Mac/i.test(ua);
  const tips = [zh ? '在 ChatGPT 等内置浏览器中，请先复制下方网址，粘贴到外部浏览器打开。' : 'In ChatGPT or another in-app browser, copy the link below and open it in a separate browser.'];
  if (ios) tips.push(zh ? 'Safari → 分享 → 添加到主屏幕 → 添加。如有「作为网页 App 打开」，请开启。' : 'Safari → Share → Add to Home Screen → Add. Enable Open as Web App if available.');
  else if (android) tips.push(zh ? '在 Chrome 右上角点 ⋮ → 添加到主屏幕 → 安装。' : 'Chrome → ⋮ → Add to Home screen → Install.');
  else {
    if (mac) tips.push(zh ? 'Mac Safari（macOS 14 或更新版本）→ 文件 → 添加到程序坞 → 添加。' : 'Mac Safari (macOS 14+) → File → Add to Dock → Add.');
    tips.push(zh ? 'Chrome → 右上角 ⋮ → 投放、保存和分享 → 将网页安装为应用。' : 'Chrome → ⋮ → Cast, save, and share → Install page as app.');
  }
  installGuideBody.replaceChildren(...tips.map(text => {
    const p = document.createElement('p');
    p.textContent = text;
    return p;
  }));
  copyUrl.textContent = zh ? '复制安装网址' : 'Copy installation link';
  installModal.classList.remove('hidden');
  installModal.classList.add('flex');
  copyUrl.focus();
});
