import { mobilePlayback, guideEnvelope } from './practice-audio.js?v=162';
import { primeAudio, ensureAudioSession, isIosStandalone, resetPlaybackSession, closeAudioContext, resumePlaybackContext, getMic, makeRecorder, micHint, resumeMic, meterTest, muteSink, inspectInputTrack, holdWakeLock, releaseWakeLock } from './mic.js?v=178';
// VocoFix v145 — 双引擎声乐练习室核心交互引擎（多候选 pYIN + Viterbi 八度追踪 + 5 维声学显微镜 + Google 2026 三核原生音频听诊 + 完整无损 WAV 原声回听）
import { detectPitchYIN, medianFilterMidi } from './yin-pitch.js?v=145';
import { buildLocalCoachReport, measureTake, scanRecording } from './coach-engine.js?v=146';
import {
  getDiagnosisHistory, saveDiagnosisHistory, stopHistoryAudio,
  renderHistoryList,
  classifyVoiceType,
  initWarmupsUI,
  openWarmupModalById,
  initMetronome, isWarmupCaptureBusy, resetWarmupPlayback,
} from './suno-features.js?v=192';
import { initVolocoStudio, encodeWav, createLouderReportPreview } from './voloco-studio.js?v=192';
import { initPianoKeyboard, stdMidiToVocalLabel } from './piano-keyboard.js?v=200';
import { FULL_I18N } from './i18n.js?v=200';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const LEAD_FORWARD_ENDPOINT = 'https://formsubmit.co/ajax/x573447800@gmail.com';
const CREEM_CHECKOUT_URL = 'https://www.creem.io/product/prod_3n2SMhkz2pb4NXUC1aec4k';
const PRO_ACTIVE_KEY = 'vf_pro_active';
const AI_FREE_USED_KEY = 'vf_en_free_ai_used';
function isProActive() {
  try { return localStorage.getItem(PRO_ACTIVE_KEY) === '1'; } catch { return false; }
}
function syncProBadgeUI() {
  const pro = isProActive();
  const isZh = currentLang === 'zh';
  if (!isZh && els.headerCtaBtn) {
    els.headerCtaBtn.textContent = pro ? 'Pro Active ✓' : (FULL_I18N.en.header_trial || 'Pro · $4.95/mo');
  }
  elVF('vfProOffer')?.classList.toggle('hidden', isZh || pro);
}
// Creem 支付成功回跳 ?pro=activated 自动激活本地 Pro 状态并清理 URL 参数
(function handleProActivationReturn() {
  try {
    const u = new URL(location.href);
    if (u.searchParams.get('pro') === 'activated') {
      localStorage.setItem(PRO_ACTIVE_KEY, '1');
      u.searchParams.delete('pro');
      history.replaceState(null, '', u.pathname + (u.search ? u.search : '') + u.hash);
      window.addEventListener('DOMContentLoaded', () => {
        const bn = document.getElementById('buildNotice');
        if (bn) {
          bn.textContent = '✓ VocoFix Pro Activated! Unlimited AI voice checks unlocked.';
          bn.hidden = false;
          setTimeout(() => { bn.hidden = true; }, 7000);
        }
      }, { once: true });
    }
  } catch {}
})();
// 公网真 AI 联合听音安全代理（API Key 加密锁在云端 Secret，前端 0 暴露，单 IP 每日限免 5 次）
const CLOUD_ANALYZE_URL = window.VOCOFIX_API_URL || 'https://vocofix-api.hmclab.cn/api/analyze';
let analyzeReqSeq=0,guide=null,activeAudio=null,cloudJob=null;
const elVF=id=>document.getElementById(id);
const trVF=(zh,en)=>currentLang==='zh'?zh:en;
const localCoach=()=>buildLocalCoachReport(lastMetrics,currentLang,referenceMidi(),lastMetrics?.source==="demo_clip"?null:guide);
function resetAI(){
  cloudJob?.abort();cloudJob=null;
  elVF('vfAIText').textContent='';
  const wb=elVF('vfWordBar');
  if(wb){wb.innerHTML='';wb.classList.add('hidden')}
  elVF('vfAI').disabled=false;
}

let volocoCtrl = null;
let pianoCtrl = null;
let metroCtrl = null;
let restoreAudioPending=false,restoreAudioNoticeTimer=0;
let lastReport = null;
let lastMetrics = null;
let lastPitchHistory = [];
let lastAudioUrl = null;
let checkMode = '', takeSerial = 0, latestTakeId = null, selectedTakeId = null, playbackRequest = 0;
const numberedTakes = [];
let demoAudioUrl = null;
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
// 双语自适应音名：中文采用中国声乐记谱 (中央C=C3=261.63Hz)，英文采用国际科学记谱 SPN (中央C=C4=261.63Hz)
function midiToNoteName(midiFloat, lang = currentLang) {
  const rounded = Math.round(midiFloat);
  const name = NOTE_NAMES[((rounded % 12) + 12) % 12];
  const zh = String(lang || '').toLowerCase().startsWith('zh');
  const octave = Math.floor(rounded / 12) - (zh ? 2 : 1);
  const cents = Math.round((midiFloat - rounded) * 100);
  return { note: `${name}${octave}`, cents, rounded };
}

function applyThemeUI() {
  const isLight = currentTheme === 'light';
  document.documentElement.classList.toggle('theme-light', isLight);
  document.documentElement.classList.toggle('dark', !isLight);
  const metaTheme = document.getElementById('metaThemeColor');
  if (metaTheme) metaTheme.setAttribute('content', isLight ? '#f8f7f5' : '#101011');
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
    goalSelect.innerHTML='<option value="auto">'+(guide?trVF('示范旋律','Guide melody'):trVF('自由唱 · 最近半音','Free · nearest note'))+'</option>'+shared;
    goalSelect.value = prev;
    playGoalBtn?.classList.toggle('hidden', goalSelect.value === 'auto');
  }

  // 音高检测下拉框（MIDI 36..74）：中文 C1–D4 (中央C=C3)，英文 C2–D5 (中央C=C4)，全站音名统一
  if (tunerTargetSelect) {
    const prevT = tunerTargetSelect.value || 'auto';
    const vocalOpts = [];
    for (let m = 36; m <= 74; m++) {
      vocalOpts.push(`<option value="${m}">${stdMidiToVocalLabel(m, currentLang)} · ${midiToFreq(m).toFixed(2)} Hz</option>`);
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
  const targetMidi = val !== 'auto' && Number.isFinite(Number(val)) ? Number(val) : 69; // 默认 440.00 Hz (中文 A3 / 英文 A4)
  const n = stdMidiToVocalLabel(targetMidi, currentLang);
  const hz = midiToFreq(targetMidi).toFixed(2);
  tunerPlayRefText.textContent = zh ? `音叉 ${n} · ${hz} Hz` : `Fork ${n} · ${hz} Hz`;
}

tunerTargetSelect?.addEventListener('change', syncTunerRefLabel);
tunerPlayRefBtn?.addEventListener('click', () => {
  const val = tunerTargetSelect?.value || 'auto';
  const targetMidi = val !== 'auto' && Number.isFinite(Number(val)) ? Number(val) : 69;
  playReferenceTone(midiToFreq(targetMidi), 1.25, true);
});

let currentMobileTone;
async function playReferenceTone(freq, durSec = 1.1, tuningFork = false) {
  ensureAudioSession('playback');
  if (mobilePlayback) closeAudioContext(currentMobileTone);
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (mobilePlayback) currentMobileTone = ctx;
  if(!await resumePlaybackContext(ctx)){closeAudioContext(ctx);return false}
  if(mobilePlayback&&ctx!==currentMobileTone){closeAudioContext(ctx);return false}
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.value = freq;
  // 音准页使用音叉式单一基频、自然衰减；分析对照音保留原有谐波音色。
  if(tuningFork){
    g.gain.setValueAtTime(.001,now);
    g.gain.linearRampToValueAtTime(mobilePlayback ? .54 : .38,now+.014);
    g.gain.exponentialRampToValueAtTime(mobilePlayback ? .31 : .21,now+durSec*.35);
    g.gain.exponentialRampToValueAtTime(.001,now+durSec);
  }else{
    const osc2=ctx.createOscillator(), g2=ctx.createGain();
    osc2.type='triangle';
    osc2.frequency.value=freq*2;
    g2.gain.value=mobilePlayback ? .28 : .16;
    guideEnvelope(g.gain,now,durSec,.03);
    osc2.connect(g2).connect(g);
    osc2.start(now);
    osc2.stop(now+durSec+.05);
  }
  osc.connect(g);
  g.connect(ctx.destination);
  osc.start(now);
  osc.stop(now+durSec+.05);
  setTimeout(() => closeAudioContext(ctx), (durSec + 0.15) * 1000);
  return true;
}

goalSelect?.addEventListener('change', () => {
  const isAuto = goalSelect.value === 'auto';
  playGoalBtn?.classList.toggle('hidden', isAuto);
  refreshReport();
});

playGoalBtn?.addEventListener('click', () => {
  const m = Number(goalSelect?.value);
  if (Number.isFinite(m)) playReferenceTone(midiToFreq(m), 1.2);
});

function applyReportLanguageUI() {
  const isZh = currentLang === 'zh';
  const langLabel = document.getElementById('langLabel');
  if (langLabel) langLabel.textContent = isZh ? 'EN' : '中文';

  phoneLabels();
  document.documentElement.lang=isZh?'zh-CN':'en';
  document.title=isZh?'VocoFix — 30 秒免费声音体检仪 · 14 年声乐教练 1 对 1 纠音':'VocoFix — 30-Second Acoustic Voice Check (Pitch, Tension & Breathiness)';
  document.querySelectorAll('[data-zh]').forEach(n=>n.textContent=isZh?n.dataset.zh:n.dataset.en);
  drawPractice();
  drawTakeNumbers();
  if(checkMode){const mode=checkMode;checkMode="";choosePracticalMode(mode)}
  const title=document.querySelector('#statusText.freeTitle');
  if(title)title.textContent=isZh?'自由录音':'Free recording';
  const dict = FULL_I18N[currentLang] || FULL_I18N.en;
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (dict[key]) el.textContent = dict[key];
  });

  const map = {
    reportTitleLabel: trVF('音高达标率 · ±25 音分','On pitch · ±25 cents'),reportUnitLabel:'%',
    lblPitch:trVF('长音时长','Hold'),lblThroat:trVF('音高跨度','Spread'),
    lblBreath:trVF('首尾音量差','Level Δ'),lblBlend:trVF('跳进次数','Leaps'),
    reportDrillHeading:trVF('下一步怎么练','Practice next'),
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
  // 中文环境显示 ¥49 真人教练卡与弹窗微信直联；英文海外环境彻底隐藏中文教练卡，展示纯软件 VocoFix Pro ($4.95/mo) 订阅卡与 Creem 结账按钮
  elVF('vfCoachOffer')?.classList.toggle('hidden', !isZh);
  elVF('vfModalWechatBox')?.classList.toggle('hidden', !isZh);
  elVF('vfModalCreemBox')?.classList.toggle('hidden', isZh);
  els.waitlistForm?.classList.toggle('hidden', isZh);
  syncProBadgeUI();
  ['vfCoachCopyStatus', 'vfModalCopyStatus'].forEach((id) => { const n = elVF(id); if (n) n.textContent = ''; });
  ['vfCopyWechatBtn', 'vfModalCopyWechatBtn'].forEach((id) => elVF(id)?.classList.remove('is-copied'));
  ['vfCoachContactReveal', 'vfModalContactReveal'].forEach((id) => { const r = elVF(id); if (r) r.hidden = true; });

  populateGoalSelect();
  renderDetectedNotes();
  initWarmupsUI();
  renderHistoryList();
  if (pianoCtrl) pianoCtrl.syncLang();
  if (metroCtrl) metroCtrl.syncLang();
  if (hasRenderedReport && lastMetrics && !els.reportSection.classList.contains('hidden')) {
    resetAI();const refreshed=localCoach();
    const tailRow = (refreshed.rows || []).at(-1);
    if (!isRecording && els.liveNote) els.liveNote.textContent = tailRow ? midiToNoteName(tailRow.mid).note : '—';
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
let lastWaveTime=-Infinity;
const lowMotion=window.matchMedia('(prefers-reduced-motion: reduce)');
function animateSilkWave(time=0) {
  const delay=isRecording?32:lowMotion.matches?1000:80;
  if(time-lastWaveTime<delay){requestAnimationFrame(animateSilkWave);return}
  lastWaveTime=time;
  const c = els.silkCanvas;
  if (c && c.offsetWidth && !document.hidden && !document.getElementById('diagPanel')?.classList.contains('hidden') && c.getBoundingClientRect().bottom>0) {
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
    const colors = isLight ? ['#c53514','#ce530c','#e46024','#c42a48','#ea7330'] : ['#ff642b','#ffab6d','#ffd4aa','#ff7755','#ffad61'];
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
    if(!lowMotion.matches)silkPhase += isRecording ? 0.09 : 0.042;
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

function detectVocalFrame(buf, sampleRate, prevFreq = 0) {
  const { minFreq, maxFreq } = getRangeBounds();
  const res = detectPitchYIN(buf, sampleRate, {
    minFreq,
    maxFreq,
    threshold: 0.20,
    minRms: 0.006,
    prevFreq,
    fullAcoustics: false,
  });
  if (res.freq <= 0 || res.clarity < 0.72) {
    return { freq: -1, rms: res.rms, clarity: res.clarity };
  }
  return res;
}

function drawReportDualChart(history, hotspots = []) {
  const c = els.reportDualCanvas;
  if (!c) return;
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

// ======================== 精准跳转与完整原声回放（解决未加载元数据 seek 失效与 iOS 会话切回扬声器） ========================
// 跳转报告标记始终回到报告对应的最新录音；编号回听不改变报告或上传对象。
function seekAndPlayReportAudio(sec = 0) {
  if(lastAudioUrl && els.reportAudioPlayer.src!==lastAudioUrl)selectTake(latestTakeId,false);
  playSelectedTake(sec);
}
function playSelectedTake(sec=0) {
  const player=els.reportAudioPlayer;
  if(!player?.src || isRecording)return;
  const run=++playbackRequest, url=player.src;
  ensureAudioSession('playback');
  const startPlay=()=>{
    if(run!==playbackRequest || player.src!==url || isRecording || elVF('diagPanel').classList.contains('hidden'))return;
    try {
      const dur=Number.isFinite(player.duration)&&player.duration>0?player.duration:null;
      player.currentTime=dur==null?Math.max(0,Number(sec)||0):Math.min(Math.max(0,Number(sec)||0),Math.max(0,dur-.05));
      player.play().catch(()=>{phoneLabels()});
    } catch {}
  };
  if(player.readyState>=1)startPlay();
  else if(!(Number(sec)>0)){
    // 首次回听直接在点击手势内调用 play，避免 iOS 等元数据后拦截播放。
    try{player.currentTime=0;player.play().catch(()=>phoneLabels())}catch{}
  }else {player.addEventListener('loadedmetadata',startPlay,{once:true});try{player.load()}catch{}}
}
function drawTakeNumbers() {
  const rail=elVF('vfTakeNumbers');rail.replaceChildren();rail.hidden=!numberedTakes.length;
  for(const take of numberedTakes){
    const b=document.createElement('button');b.type='button';b.textContent=String(take.id);
    b.setAttribute('aria-label',trVF('录音 '+take.id,'Take '+take.id));
    b.setAttribute('aria-pressed',String(selectedTakeId===take.id));
    b.onclick=()=>{if(!isRecording)selectTake(take.id,true)};
    rail.append(b);
  }
  scrollSelectedTake();
  const label=elVF('vfLatestTake');
  label.textContent=latestTakeId==null?trVF('前 30 秒 · 本机测量','First 30s · on device'):trVF('录音 '+latestTakeId+' · 前30秒','Take '+latestTakeId+' · first 30s');
}
function scrollSelectedTake(){
  const rail=elVF('vfTakeNumbers'), active=rail.querySelector('[aria-pressed=true]');
  if(!active||rail.hidden)return;
  const a=active.getBoundingClientRect(),r=rail.getBoundingClientRect();
  if(a.right>r.right)rail.scrollLeft+=a.right-r.right+2;
  else if(a.left<r.left)rail.scrollLeft-=r.left-a.left+2;
}
function selectTake(id,autoplay=false){
  const url=id==null?demoAudioUrl:numberedTakes.find(t=>t.id===id)?.url;
  if(!url || isRecording)return;
  const player=els.reportAudioPlayer;
  ++playbackRequest;player.pause();
  if(player.src!==url){player.src=url;player.volume=1;try{player.load()}catch{}}
  selectedTakeId=id;drawTakeNumbers();phoneLabels();syncTakeProgress();
  if(autoplay)playSelectedTake(0);
}
function rememberNumberedTake(blob,clipTitle,louderPreview){
  const url=URL.createObjectURL(louderPreview || blob);
  if(clipTitle==='__demo__'){
    if(demoAudioUrl)URL.revokeObjectURL(demoAudioUrl);
    demoAudioUrl=url;latestTakeId=null;
  }else{
    if(demoAudioUrl){URL.revokeObjectURL(demoAudioUrl);demoAudioUrl=null}
    latestTakeId=++takeSerial;
    numberedTakes.push({id:latestTakeId,url});
    // 仅保留本页最近30段回听，已存练习记录不受影响，编号持续递增。
    if(numberedTakes.length>30)URL.revokeObjectURL(numberedTakes.shift().url);
  }
  lastAudioUrl=url;selectTake(latestTakeId,false);
}
function syncTakeProgress(){
  const player=els.reportAudioPlayer, seek=elVF('vfTakeSeek'), out=elVF('vfTakeTime');
  const duration=Number.isFinite(player.duration)?player.duration:0, time=Number.isFinite(player.currentTime)?player.currentTime:0;
  const fmt=value=>Math.floor(value/60)+':'+String(Math.floor(value%60)).padStart(2,'0');
  seek.value=duration?Math.min(1000,Math.round(time/duration*1000)):0;
  seek.disabled=!duration;out.textContent=fmt(time)+' / '+fmt(duration);
  elVF('vfTakeProgress').hidden=!player.src;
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
        ? (guide?'跟唱模式 · 首个稳定音对齐，保持原速。':'自由唱 · 按最近半音比对，不核对原曲。')
        : (guide?'Guide aligned at first stable note. Match its tempo.':'Nearest semitone only, not song accuracy.');
    }
  }

  const rows = [];
  for (const {start:sec,mid:avgMidi,cents} of lastReport?.rows || []) {
    const freq = midiToFreq(avgMidi);
    const noteObj = midiToNoteName(avgMidi);
    if(cents==null)continue;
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

function renderFour(r){
  const t=trVF;
  const dims=r.fiveDim?.dimensions;
  const focus=!r.usable
    ? t('人声太短，请清唱 5 秒','Sing solo for 5 seconds')
    : (r.aiFocusHeadline || r.fiveDim?.focusHeadline || t('5 维声学初诊已完成','5D acoustic screening ready'));
  elVF('vFocus').textContent=focus;
  const lines=elVF('vAdvice').children;
  function show(i,dim,fallbackLabel,fallbackTip){
    const line=lines[i];
    if(!line)return;
    const btn=line.querySelector('button');
    const label=dim?.badge || fallbackLabel;
    const tip=dim?.tip || fallbackTip;
    line.dataset.status=dim?.status || 'neutral';
    line.querySelector('strong').textContent=label;
    line.querySelector('p').textContent=tip;
    const hasMark=dim && Number.isFinite(dim.timestampSec);
    btn.hidden=!hasMark;
    btn.textContent=hasMark?('▶ '+(dim.timestamp || (Math.floor(dim.timestampSec/60)+':'+(dim.timestampSec%60<10?'0':'')+(dim.timestampSec%60).toFixed(1)))+(dim.word?` 「${dim.word}」`:'')):'';
    btn.onclick=hasMark?()=>seekAndPlayReportAudio(dim.timestampSec):null;
  }
  show(0, dims?.pitch, t('可比音段不足','Need more notes'), t('先听对照音，再用「啊」模唱 3 秒。','Listen, then echo on “ah” for 3 seconds.'));
  show(1, dims?.breath, t('需要长音','Hold a note'), t('麦距不变，用「呜」平稳唱 3 秒。','Hold “oo” for 3 seconds at a fixed mic distance.'));
  show(2, dims?.resonance, t('共鸣初测','Resonance'), t('用清晰元音唱一句，检测 2.5–3.4kHz 歌手共振峰与共鸣位置。','Sing a clear vowel phrase to inspect mask ring & formants.'));
  show(3, dims?.larynx, t('喉位初测','Larynx'), t('包含中高音上行，系统将基于共振峰与微抖动测算喉位稳定度。','Include ascending phrases to inspect larynx stability.'));
  show(4, dims?.register, t('换声初测','Register'), t('跨音区演唱或上行滑音即可检测换声断层与声区过渡。','Sing across registers to check passaggio continuity.'));
}

// 练习数据只使用本机有效音高片段，不把本次识别音域当作完整生理音域。
function practicalMeasurements(report) {
  const finite = Number.isFinite;
  const validRange=report?.usable && finite(report.lowMidi) && finite(report.highMidi) && report.lowMidi>0 && report.highMidi>=report.lowMidi;
  return { low:validRange?report.lowMidi:null, high:validRange?report.highMidi:null,
    held:report?.usable&&finite(report.held)?report.held:null,
    width:report?.usable&&finite(report.longWidth)?report.longWidth:null,
    level:report?.usable&&finite(report.levelChange)?report.levelChange:null,
    within:report?.comparable&&finite(report.within)?report.within:null, reference:report?.reference||'' };
}
function practicalRange(m) {
  return m?.low!=null ? midiToNoteName(m.low).note+' – '+midiToNoteName(m.high).note : '—';
}
function updatePractical(report) {
  const m=practicalMeasurements(report), t=trVF;
  elVF('vfRangeResult').textContent=practicalRange(m);
  elVF('vfRangeSpan').textContent=m.low==null?t('有效音高不足','Not enough pitch data'):t('本次识别 '+Math.round(m.high-m.low)+' 个半音','Detected span '+Math.round(m.high-m.low)+' semitones');
  elVF('vfHoldResult').textContent=m.held==null?'—':m.held.toFixed(1)+' s';
  elVF('vfHoldVariation').textContent=m.width==null?t('试唱同一个音 3–5 秒','Hold one note for 3–5s'):t('音高波动 '+m.width+'¢','Pitch spread '+m.width+'¢')+(m.level==null?'':' · '+t('音量变化 ','Level change ')+(m.level>0?'+':'')+m.level+' dB');
}
function choosePracticalMode(mode) {
  checkMode=checkMode===mode?'':mode;
  const tips={range:trVF('从舒适低音轻柔唱到舒适高音；不用勉强极限。','Sing gently from comfortable low to high; do not force extremes.'),hold:trVF('选舒服的一个音，轻唱「啊」3–5 秒，正常换气即可。','Choose one comfortable pitch, sustain “ah” for 3–5 seconds, and breathe normally.')};
  const tip=elVF('vfCheckTip');tip.hidden=!checkMode;tip.textContent=tips[checkMode]||'';
  elVF('vfAnalysisModes').querySelectorAll('[data-check]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.check===checkMode)));
}
function setupPractical() {
  elVF('vfAnalysisModes').querySelectorAll('[data-check]').forEach(b=>b.onclick=()=>choosePracticalMode(b.dataset.check));
}

function renderReport(report, audioBlob = null, clipTitle = '', historySnapshot = [], shouldScroll = true, louderPreview = null) {
  hasRenderedReport = true;
  lastReport = report;
  updatePractical(report);
  if(shouldScroll){
    elVF('vDetails').open=false;
    const rev=elVF('vfCoachContactReveal');if(rev)rev.hidden=true;
    const st=elVF('vfCoachCopyStatus');if(st)st.textContent='';
    elVF('vfCopyWechatBtn')?.classList.remove('is-copied');
  }
  renderFour(report);
  phoneLabels();
  lastPitchHistory = historySnapshot.slice();

  els.reportSection.classList.remove('hidden');
  elVF('vfLastReportOpen').hidden=false;
  const tail = (report.rows || []).at(-1);
  if(!isRecording)els.liveCents.textContent=tail?.cents==null?'—':(tail.cents>0?'+':'')+tail.cents+'¢';
  els.engineBadge.textContent=trVF('本机 · ','Local · ')+report.reference;
  els.overallScore.textContent = report.overallScore ?? report.within ?? '—';
  els.avgCents.textContent = report.avgCents == null ? '—' : `${report.avgCents > 0 ? '+' : ''}${report.avgCents}¢`;
  els.statVoicedRatio.textContent = `${report.acousticStats?.voicedRatio ?? 0}%`;
  els.statPeakDb.textContent = report.acousticStats?.peakDbfs == null ? '—' : `${report.acousticStats.peakDbfs} dBFS`;
  els.scorePitch.textContent=report.fiveDim?.dimensions?.pitch?.score!=null?report.fiveDim.dimensions.pitch.score:(report.held?report.held+'s':'—');
  els.scoreThroat.textContent=report.fiveDim?.dimensions?.larynx?.score!=null?report.fiveDim.dimensions.larynx.score:(report.longWidth==null?'—':report.longWidth+'¢');
  els.scoreBreath.textContent=report.fiveDim?.dimensions?.breath?.score!=null?report.fiveDim.dimensions.breath.score:(report.levelChange==null?'—':report.levelChange+'dB');
  els.scoreBlend.textContent=report.fiveDim?.dimensions?.register?.score!=null?report.fiveDim.dimensions.register.score:(report.leaps??'—');
  elVF('vfAI').hidden=!report.usable||!activeAudio;
  elVF('vfCard').hidden=!report.comparable;
  elVF('vfCardStatus').textContent='';
  els.coachSummary.textContent = report.coachSummary || '';

  // VocalCoachBench 协议增强区块：0–5 档位锚点 / Top-3 优先改 / 真实亮点（纯本地无字段时自动隐藏）
  const vcbMetaBar = document.getElementById('vcbMetaBar');
  const vcbTierBadge = document.getElementById('vcbTierBadge');
  const vcbTop3Wrap = document.getElementById('vcbTop3Wrap');
  const vcbScoreRationale = document.getElementById('vcbScoreRationale');
  const vcbStrengthBox = document.getElementById('vcbStrengthBox');
  const zhLocal = currentLang === 'zh';
  const escHtml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const catLabel = (cat) => {
    const map = zhLocal
      ? { PITCH: '音准', RHYTHM: '节奏', DICTION: '咬字', BREATH: '气息', PHONATION: '发声/共鸣', VOCALIZATION: '发声/共鸣', TECHNIQUE: '技巧/换声', EXPRESSION: '表达' }
      : { PITCH: 'Pitch', RHYTHM: 'Rhythm', DICTION: 'Diction', BREATH: 'Breath', PHONATION: 'Phonation', VOCALIZATION: 'Phonation', TECHNIQUE: 'Technique', EXPRESSION: 'Expression' };
    return map[String(cat || '').toUpperCase()] || '';
  };
  let hasVcbMeta = false;
  if (vcbTierBadge) {
    if (Number.isFinite(Number(report.qualityScore0to5))) {
      const q = Number(report.qualityScore0to5).toFixed(1);
      const tierNamesZh = ['无法听清', '基础很弱', '问题较明显', '合格业余', '良好·小瑕疵', '专业优秀'];
      const tierNamesEn = ['Unusable', 'Very weak', 'Major issues', 'Adequate amateur', 'Good · minor flaws', 'Excellent'];
      const idx = Math.max(0, Math.min(5, Math.round(Number(q))));
      const confPct = Number.isFinite(Number(report.scoreConfidence)) ? ` · ${Math.round(Number(report.scoreConfidence) * 100)}%` : '';
      vcbTierBadge.textContent = zhLocal
        ? `专业档位 ${q} / 5（${tierNamesZh[idx]}${confPct}）`
        : `Tier ${q} / 5 (${tierNamesEn[idx]}${confPct})`;
      vcbTierBadge.classList.remove('hidden');
      hasVcbMeta = true;
    } else {
      vcbTierBadge.classList.add('hidden');
    }
  }
  if (vcbTop3Wrap) {
    const top3 = Array.isArray(report.top3Issues) ? report.top3Issues : [];
    const top3Conf = Array.isArray(report.top3IssueConfidences) ? report.top3IssueConfidences : [];
    if (top3.length) {
      vcbTop3Wrap.innerHTML = `<span class="text-zinc-500 mr-0.5">${zhLocal ? '优先改' : 'Top priorities'}:</span>` + top3.map((cat, i) => {
        const lbl = escHtml(catLabel(cat) || cat);
        const pct = Number.isFinite(Number(top3Conf[i])) ? ` ${Math.round(Number(top3Conf[i]) * 100)}%` : '';
        return `<span class="px-2 py-0.5 rounded-full bg-rose-500/12 text-rose-200 border border-rose-400/25 font-medium">#${i + 1} ${lbl}${pct}</span>`;
      }).join('');
      vcbTop3Wrap.classList.remove('hidden');
      hasVcbMeta = true;
    } else {
      vcbTop3Wrap.classList.add('hidden');
    }
  }
  if (vcbScoreRationale) {
    if (report.scoreRationale) {
      vcbScoreRationale.textContent = report.scoreRationale;
      vcbScoreRationale.classList.remove('hidden');
      hasVcbMeta = true;
    } else {
      vcbScoreRationale.classList.add('hidden');
    }
  }
  if (vcbStrengthBox) {
    const strengths = Array.isArray(report.strengthClaims) ? report.strengthClaims.filter((x) => x?.text) : [];
    if (strengths.length) {
      vcbStrengthBox.innerHTML = `<div class="text-[11px] font-bold uppercase tracking-wider text-emerald-300">${zhLocal ? '听出的亮点（继续保持）' : 'Heard Strengths'}</div>` + strengths.map((s) => {
        const lbl = catLabel(s.category);
        const hasSeek = Number.isFinite(Number(s.timestampSec));
        const seekBtn = hasSeek
          ? `<button type="button" data-seek-sec="${Number(s.timestampSec)}" class="vcb-strength-seek ml-2 inline-flex items-center px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-200 font-mono text-[10px] cursor-pointer">▶ ${escHtml(s.timestamp || Number(s.timestampSec).toFixed(1) + 's')}${s.word ? ` 「${escHtml(s.word)}」` : ''}</button>`
          : '';
        return `<p class="text-xs text-emerald-50/90 leading-relaxed">${lbl ? `<span class="text-emerald-300 font-semibold">[${escHtml(lbl)}]</span> ` : ''}${escHtml(s.text)}${seekBtn}</p>`;
      }).join('');
      vcbStrengthBox.querySelectorAll('.vcb-strength-seek').forEach((btn) => {
        btn.addEventListener('click', () => seekAndPlayReportAudio(Number(btn.getAttribute('data-seek-sec'))));
      });
      vcbStrengthBox.classList.remove('hidden');
      hasVcbMeta = true;
    } else {
      vcbStrengthBox.classList.add('hidden');
    }
  }
  if (vcbMetaBar) vcbMetaBar.classList.toggle('hidden', !hasVcbMeta);

  if (audioBlob && els.reportAudioPlayer && els.reportAudioWrap) {
    rememberNumberedTake(audioBlob,clipTitle,louderPreview);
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
      (issue, idx) => {
        const rank = Number.isFinite(Number(issue.priorityRank)) ? Number(issue.priorityRank) : null;
        const cLabel = catLabel(issue.category);
        const confText = Number.isFinite(Number(issue.confidence)) ? `${Math.round(Number(issue.confidence) * 100)}%` : '';
        const rxText = issue.prescription ? escHtml(issue.prescription) : '';
        const rxReps = issue.prescriptionReps ? ` · ${escHtml(issue.prescriptionReps)}` : '';
        const safeWarn = issue.safetyFlag
          ? `<div class="text-[10px] text-amber-300/90">🛡 ${zh ? '已启用安全发声替代建议' : 'Replaced with safer vocal exercise'}</div>`
          : '';
        const rxBlock = rxText
          ? `<div class="mt-2 pt-2 border-t border-white/[0.07] space-y-1">
              <div class="text-[10px] font-bold uppercase tracking-wider text-[#61EFCA]">${zh ? '1:1 针对性处方' : 'Targeted Fix'}${rxReps}</div>
              <p class="text-xs text-zinc-200 leading-relaxed">${rxText}</p>
              ${safeWarn}
            </div>`
          : '';
        const wordHint = issue.word ? ` 「${escHtml(issue.word)}」` : '';
        return `
      <div class="studio-card rounded-2xl p-5 border-l-4 ${idx === 0 ? 'border-l-rose-400' : 'border-l-amber-400/80'} space-y-2">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-1.5">
            ${rank ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-white/[0.08] text-zinc-200">#${rank}</span>` : ''}
            <span class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-rose-500/15 text-rose-300 border border-rose-500/30">${escHtml(issue.badge)}</span>
            ${cLabel ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-medium bg-white/[0.05] text-zinc-300 border border-white/[0.08]">${escHtml(cLabel)}${confText ? ` · ${confText}` : ''}</span>` : ''}
          </div>
          <button type="button" data-seek-sec="${Number(issue.timestampSec ?? 0)}" class="issue-replay-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#61EFCA]/12 hover:bg-[#61EFCA]/25 text-[#61EFCA] font-mono text-[11px] font-semibold transition cursor-pointer">
            ▶ ${zh ? `跳至 ${escHtml(issue.timestamp)}${wordHint} 回听` : `Play ${escHtml(issue.timestamp)}${wordHint}`}
          </button>
        </div>
        <h4 class="font-bold text-sm text-white">${escHtml(issue.title)}</h4>
        <p class="text-xs text-zinc-400 leading-relaxed">${escHtml(issue.why)}</p>
        ${rxBlock}
      </div>`;
      }
    )
    .join('');

  els.issuesGrid.querySelectorAll('.issue-replay-btn').forEach((btn) => {
    btn.addEventListener('click', () => seekAndPlayReportAudio(Number(btn.getAttribute('data-seek-sec'))));
  });

  els.drillName.textContent = report.primaryDrill.name;
  els.drillSteps.innerHTML = report.primaryDrill.steps.map((s) => `<li class="leading-relaxed">${escHtml(s)}</li>`).join('');

  if (els.jumpDrillBtn) {
    els.jumpDrillBtn.onclick = () => {
      switchMode('warmups');
      const drillId = report.primaryDrill?.id || 'wakeup';
      openWarmupModalById(drillId, true);
    };
  }

  drawReportDualChart(lastPitchHistory, report.hotspots || []);
  renderNoteAuditTable(lastPitchHistory);

  if (clipTitle!=='__demo__' && audioBlob && report.usable && elVF('vfRemember').checked) {
    saveDiagnosisHistory(report,audioBlob,clipTitle).then(drawPractice).catch(()=>elVF('vfCardStatus').textContent=trVF('本机记录保存失败','Could not save history'));
  }
  if (shouldScroll&&!elVF('diagPanel').classList.contains('hidden')&&!document.hidden) {
    elVF('vfCapture').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function referenceMidi() {
  return goalSelect?.value && goalSelect.value !== 'auto' ? Number(goalSelect.value) : null;
}
function refreshReport(){
  phoneLabels();
  resetAI();if(lastMetrics&&!els.reportSection.classList.contains('hidden'))renderReport(localCoach(),null,'__demo__',lastPitchHistory,false);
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

const stopMicTest=meterTest(elVF('vfTestMic'),elVF('vfTestResult'),()=>currentLang==='zh',()=>isRecording||els.recordBtn.disabled);
function captureUI(running){
  elVF('vfCapture').classList.toggle('busy',running);
  for(const id of ['sampleDemoBtn','vfGuide','vfClearGuide','vfTestMic','fileInput','playGoalBtn','goalNoteSelect','langToggleBtn']){
    const node=elVF(id);if(node)node.disabled=running;
  }
  elVF('vfActions').querySelector('label').toggleAttribute('inert',running);
}
function failedCapture(err,phase){
  captureUI(false);
  isRecording=false;
  clearInterval(timerId);cancelAnimationFrame(rafId);
  if(mediaRecorder?.state==='recording')try{mediaRecorder.stop()}catch{}
  mediaStream?.getTracks().forEach(t=>t.stop());
  closeAudioContext(audioCtx);ensureAudioSession('playback');
  els.recordBtnText.textContent=trVF('开始录音','Start Recording');
  els.recordBtn.classList.remove('pulse-ring');
  els.livePitchOverlay?.classList.add('hidden');
  if (recWakeHeld) { recWakeHeld = false; releaseWakeLock(); }
  els.statusText.textContent=micHint(err,currentLang==='zh',phase);
}
let recWakeHeld = false;
async function startRecording() {
  ++playbackRequest;els.reportAudioPlayer.pause();
  stopMicTest();elVF('vfTestResult').textContent='';
  let phase='input';
  if(els.recordBtn.disabled)return;
  els.recordBtn.disabled=true;resetAI();analyzeReqSeq++;
  try {
    els.statusText.textContent=trVF('正在请求麦克风权限…','Requesting microphone…');
    phase='audio';audioCtx=primeAudio(true);muteSink(audioCtx);phase='input';
    mediaStream=await getMic(false);phase='audio';
    if(document.hidden||elVF('diagPanel').classList.contains('hidden')){mediaStream.getTracks().forEach(t=>t.stop());closeAudioContext(audioCtx);ensureAudioSession('playback');return}
    await resumeMic(audioCtx);
    if(document.hidden||elVF('diagPanel').classList.contains('hidden')){mediaStream.getTracks().forEach(t=>t.stop());closeAudioContext(audioCtx);ensureAudioSession('playback');return}
    const trackDiag = inspectInputTrack(mediaStream, currentLang === 'zh');
    const source = audioCtx.createMediaStreamSource(mediaStream);
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 4096;
    source.connect(analyser);

    audioChunks = [];
    pitchHistory = [];
    rawMidiWindow = [];
    phase='encoder';mediaRecorder=makeRecorder(mediaStream);
    mediaRecorder.onerror=e=>{if(isRecording)failedCapture(e.error||new Error('Recorder error'),'encoder')};
    mediaRecorder.ondataavailable = (e) => { if (e.data.size > 0) audioChunks.push(e.data); };
    mediaRecorder.start();phase="analysis";
    recWakeHeld = true;
    holdWakeLock();
    captureUI(true);
    const takeRecorder=mediaRecorder;
    takeRecorder.onstop=()=>{if(isRecording&&mediaRecorder===takeRecorder)stopRecording()};
    els.timerDisplay.textContent='00:00';

    isRecording = true;
    startTime = Date.now();
    els.recordBtnText.textContent = currentLang === 'zh' ? '停止并生成报告' : 'Stop & Diagnose';
    els.recordBtn.classList.add('pulse-ring');
    els.livePitchOverlay?.classList.remove('hidden');
    els.statusText.textContent = trackDiag.warning || (currentLang === 'zh' ? '正在录音监听… 清唱 10–30 秒' : 'Recording... Sing 10–30 seconds');

    const buf = new Float32Array(analyser.fftSize);
    const loop = () => {
      if (!isRecording) return;
      analyser.getFloatTimeDomainData(buf);
      const prevF = rawMidiWindow.length ? midiToFreq(rawMidiWindow[rawMidiWindow.length - 1]) : 0;
      const { freq, rms } = detectVocalFrame(buf, audioCtx.sampleRate, prevF);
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
        const {note}=midiToNoteName(midi); const cents=Math.round(100*(midi-(referenceMidi()??Math.round(midi))));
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
    failedCapture(err,phase);
  }finally{els.recordBtn.disabled=false}
}

async function stopRecording() {
  if (!isRecording) return;
  isRecording = false;
  if (recWakeHeld) { recWakeHeld = false; releaseWakeLock(); }
  els.recordBtn.disabled=true;
  captureUI(false);
  try{
  liveRmsLevel = 0.08;
  cancelAnimationFrame(rafId);
  clearInterval(timerId);
  els.recordBtnText.textContent = currentLang === 'zh' ? '开始录音' : 'Start Recording';
  els.recordBtn.classList.remove('pulse-ring');
  els.livePitchOverlay?.classList.add('hidden');

  els.statusText.textContent=trVF("正在处理录音…","Preparing recording…");
  await new Promise((resolve) => {
    if(mediaRecorder.state==='inactive'){resolve();return}
    mediaRecorder.onstop = resolve;
    mediaRecorder.stop();
  });
  mediaStream.getTracks().forEach((t) => t.stop());
  closeAudioContext(audioCtx);ensureAudioSession('playback');

  const blob = new Blob(audioChunks, { type: mediaRecorder.mimeType || 'audio/webm' });
  const micTitle = currentLang === 'zh' ? '麦克风清唱录音' : 'Mic Vocal Recording';
  try { await analyzeArrayBuffer(await blob.arrayBuffer(),blob,micTitle,'mic'); }
  catch(err){ els.statusText.textContent=(currentLang==='zh'?'录音解析失败，请重录：':'Recording failed: ')+err.message; }
  }catch(err){failedCapture(err,'encoder')}finally{els.recordBtn.disabled=false}
}

els.recordBtn?.addEventListener('click', () => {
  if (isRecording) stopRecording();
  else startRecording();
});

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = String(reader.result || '');
      const idx = res.indexOf(',');
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function parseTimestampToSec(ts, fallbackSec = 0) {
  if (Number.isFinite(Number(ts))) return Number(ts);
  const m = String(ts || '').match(/(\d+):(\d+(?:\.\d+)?)/);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  const s = String(ts || '').match(/(\d+(?:\.\d+)?)\s*s/i);
  if (s) return Number(s[1]);
  return Number(fallbackSec) || 0;
}

function compactCloudClip(buf, rawBlob){
  // 优先直接发送原始压缩流（如 Chrome Opus 30s 仅 ~240KB），体积缩减 93%
  const rawType = String(rawBlob?.type || '').split(';')[0].trim().toLowerCase();
  const compactTypes = new Set(['audio/webm', 'audio/ogg', 'audio/opus', 'audio/mp4', 'audio/m4a', 'audio/mpeg', 'audio/mp3', 'audio/aac']);
  if (rawBlob && rawBlob.size > 0 && rawBlob.size <= 1.2 * 1024 * 1024 && compactTypes.has(rawType) && Number.isFinite(buf.duration) && buf.duration <= 30 && buf.length / buf.sampleRate <= 30) {
    return { blob: rawBlob, mimeType: rawType };
  }
  // 回退方案：前端降采样编码为 16kHz 单声道 16-bit WAV（30s <= 960KB，完美匹配 Gemini 4 & Transcribe 1）
  const srcSr = buf.sampleRate;
  const maxLen = Math.min(buf.length, srcSr * 30);
  let channel = buf.getChannelData(0), best = -1;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const samples = buf.getChannelData(c);
    let power = 0;
    for (let i = 0; i < maxLen; i += 8) power += samples[i] ** 2;
    if (power > best) { channel = samples; best = power; }
  }
  const targetSr = srcSr > 16000 ? 16000 : srcSr;
  const ratio = srcSr / targetSr;
  const outLen = Math.max(1, Math.floor(maxLen / ratio));
  const down = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(maxLen, Math.max(start + 1, Math.floor((i + 1) * ratio)));
    let acc = 0;
    for (let j = start; j < end; j++) acc += channel[j];
    down[i] = acc / (end - start);
  }
  return {
    blob: encodeWav({ length: outLen, sampleRate: targetSr, numberOfChannels: 1, getChannelData: () => down }),
    mimeType: 'audio/wav',
  };
}

async function analyzeArrayBuffer(arrayBuf, blob, clipTitle, source='upload'){
  const reqId=++analyzeReqSeq;resetAI();activeAudio=null;
  const audioBuf=await decodePractice(arrayBuf);
  if(reqId!==analyzeReqSeq)return;
  const duration=Math.min(30,audioBuf.duration);
  // Chrome MediaRecorder 录制的 WebM 缺少总时长与 Cue 跳转索引，易导致回听播半截或无法定位；
  // 麦克风录音改用已解码 AudioBuffer 封装带精确时长头的标准 PCM WAV 供完整回放，上传长音频则保留完整原文件不截断！
  const playbackBlob = source === 'mic' ? practiceClip(audioBuf) : blob;
  if(source==='demo_clip'){goalSelect.value='auto';playGoalBtn?.classList.add('hidden')}
  pitchHistory=scanRecording(audioBuf,detectPitchYIN);
  lastMetrics=measureTake(pitchHistory,duration,source);
  const report=localCoach();
  if(source!=='demo_clip'){
    const compact=compactCloudClip(audioBuf, blob);
    activeAudio={source,wav:compact.blob,mimeType:compact.mimeType,duration};
  }
  els.timerDisplay.textContent='00:'+String(Math.round(duration)).padStart(2,'0');
  const end=report.rows.at(-1);
  els.liveNote.textContent=end?midiToNoteName(end.mid).note:'—';
  // 回听副本独立增益，保留正常分析、原声导出和练习记录的数据。
  let louderPreview=null;
  try { louderPreview=createLouderReportPreview(audioBuf)?.blob||null; } catch {}
  renderReport(report,playbackBlob,clipTitle,pitchHistory,true,louderPreview);
  els.statusText.textContent=!report.usable
    ? trVF('请关闭伴奏再清唱','Try solo voice')
    : source==='demo_clip'
      ? trVF('合成示例 · 点「原声回放」即可试听','Synthetic demo · Tap Original playback')
      : audioBuf.duration>30
        ? trVF('分析前30秒 · 原声完整回听','First 30s analyzed · full playback')
        : trVF('本机分析完成','Local analysis ready');
}
async function decodePractice(data){
  const ctx=new (window.AudioContext||window.webkitAudioContext)();
  try{return await ctx.decodeAudioData(data.slice(0))}finally{await ctx.close()}
}
function practiceClip(buf){
  const sr=buf.sampleRate,length=Math.min(buf.length,sr*30);
  let channel=buf.getChannelData(0),best=-1;
  for(let c=0;c<buf.numberOfChannels;c++){
    const samples=buf.getChannelData(c);let power=0;
    for(let i=0;i<length;i+=5)power+=samples[i]**2;
    if(power>best){channel=samples;best=power}
  }
  return encodeWav({length,sampleRate:sr,numberOfChannels:1,getChannelData:()=>channel.subarray(0,length)});
}
elVF('vfAI').onclick=async()=>{
  if(!activeAudio||cloudJob||!lastReport?.usable)return;
  // 英文海外防白嫖软门禁：首测免费，第 2 次云端 AI 深度听诊引导升级 Creem $4.95/mo Pro（已激活 Pro 直接放行）
  if(currentLang!=='zh'&&!isProActive()){
    let used=0;
    try{used=Number(localStorage.getItem(AI_FREE_USED_KEY)||0);}catch{}
    if(used>=1){
      elVF('vfAIText').textContent='You have used your 1 free AI acoustic check. Upgrade to VocoFix Pro ($4.95/mo) for unlimited AI voice checks.';
      openWaitlist();
      return;
    }
  }
  // 每次发送前确认；取消时不读取 Base64、不发请求、不影响本机结果。
  if(!window.confirm(trVF('AI 听诊会向云端服务（Gemini）发送本次录音前 30 秒以内的音频及声学测量数据。请确认已获得录音者同意。继续上传？','AI listening sends up to the first 30 seconds of audio and acoustic measurements to the cloud service (Gemini). Confirm that the recorded person has consented. Upload now?')))return;
  const task=cloudJob=new AbortController(),out=elVF('vfAIText'),button=elVF('vfAI'),wordBar=elVF('vfWordBar');
  const timer=setTimeout(()=>task.abort(),32000);
  button.disabled=true;
  const kb=Math.max(1,Math.round((activeAudio.wav?.size||0)/1024));
  out.textContent=trVF(`正在上传压缩原声（${kb} KB）进行 AI 客观初筛复核（逐词音准校准）…`,`Uploading compact audio (${kb} KB) for AI objective pitch recheck…`);
  try{
    const audioBase64=await blobToBase64(activeAudio.wav);
    if(task!==cloudJob)return;
    const resp=await fetch(['localhost','127.0.0.1'].includes(location.hostname)?'/api/analyze':CLOUD_ANALYZE_URL,{
      method:'POST',signal:task.signal,headers:{'Content-Type':'application/json'},
      body:JSON.stringify({
        metrics:lastReport.acousticDigest,
        audioBase64,
        mimeType:activeAudio.mimeType || 'audio/wav',
        source:activeAudio.source,
        lang:currentLang,
      })});
    if(task!==cloudJob)return;
    if(resp.status===429){out.textContent=trVF('今日 5 次免费 AI 深度听诊已用完，当前已保留完整本机 5 维声学报告。','Daily 5 free AI listens reached. Full local 5D report remains active.');return}
    if(!resp.ok)throw Error('HTTP '+resp.status);
    const data=await resp.json();
    if(task!==cloudJob)return;
    const aiRep=data.report;
    if(!data.ok||!aiRep)throw Error('Empty report');
    if(currentLang!=='zh'&&!isProActive()){
      try{localStorage.setItem(AI_FREE_USED_KEY,String(Number(localStorage.getItem(AI_FREE_USED_KEY)||0)+1));}catch{}
    }

    // 将 Gemini 4 真听音 5 维结论、逐词秒数与急救处方无缝回填升级进主报告卡片
    const merged = { ...lastReport };
    const dur = activeAudio.duration || lastMetrics?.duration || 30;
    if (Number.isFinite(Number(aiRep.overallScore))) merged.overallScore = Math.round(Number(aiRep.overallScore));
    if (aiRep.qualityScore0to5 != null && Number.isFinite(Number(aiRep.qualityScore0to5))) {
      merged.qualityScore0to5 = Number(aiRep.qualityScore0to5);
      merged.scoreConfidence = aiRep.scoreConfidence;
      merged.scoreRationale = aiRep.scoreRationale || '';
    }
    if (Array.isArray(aiRep.top3Issues)) {
      merged.top3Issues = aiRep.top3Issues;
      merged.top3IssueConfidences = Array.isArray(aiRep.top3IssueConfidences) ? aiRep.top3IssueConfidences : [];
    }
    if (Array.isArray(aiRep.strengthClaims)) merged.strengthClaims = aiRep.strengthClaims;
    if (Array.isArray(aiRep.diagnosisClaims)) merged.diagnosisClaims = aiRep.diagnosisClaims;
    if (Array.isArray(aiRep.prescriptionClaims)) merged.prescriptionClaims = aiRep.prescriptionClaims;
    if (aiRep.normalizationAudit) merged.normalizationAudit = aiRep.normalizationAudit;
    if (aiRep.coachSummary) merged.coachSummary = aiRep.coachSummary;
    if (aiRep.focusHeadline) merged.aiFocusHeadline = aiRep.focusHeadline;
    if (aiRep.primaryDrill?.steps?.length) merged.primaryDrill = aiRep.primaryDrill;

    if (aiRep.dimensions && merged.fiveDim?.dimensions) {
      const nextDims = { ...merged.fiveDim.dimensions };
      for (const k of ['pitch', 'breath', 'resonance', 'larynx', 'register']) {
        const d = aiRep.dimensions[k];
        if (!d) continue;
        const sec = d.timestampSec != null && Number.isFinite(Number(d.timestampSec))
          ? Math.max(0, Math.min(dur, Number(d.timestampSec)))
          : nextDims[k]?.timestampSec ?? null;
        nextDims[k] = {
          ...nextDims[k],
          status: ['good', 'warn', 'issue'].includes(d.status) ? d.status : (nextDims[k]?.status || 'neutral'),
          score: Number.isFinite(Number(d.score)) ? Math.round(Number(d.score)) : nextDims[k]?.score,
          badge: d.badge || nextDims[k]?.badge,
          tip: d.tip || nextDims[k]?.tip,
          word: d.word || '',
          timestampSec: sec,
          timestamp: sec != null ? `${Math.floor(sec / 60)}:${sec % 60 < 10 ? '0' : ''}${(sec % 60).toFixed(1)}` : null,
        };
      }
      merged.fiveDim = { ...merged.fiveDim, dimensions: nextDims };
    }

    if (Array.isArray(aiRep.issues) && aiRep.issues.length) {
      merged.issues = aiRep.issues.map((iss, idx) => {
        const sec = Math.max(0, Math.min(dur, parseTimestampToSec(iss.timestampSec ?? iss.timestamp, idx * 3)));
        return {
          ...iss,
          timestampSec: Number(sec.toFixed(1)),
          timestamp: iss.timestamp || `${Math.floor(sec / 60)}:${sec % 60 < 10 ? '0' : ''}${(sec % 60).toFixed(1)}`,
        };
      });
      merged.hotspots = merged.issues.map((iss) => ({
        startSec: iss.timestampSec,
        endSec: Math.min(dur, Number((iss.timestampSec + 1.8).toFixed(1))),
        label: iss.badge || '',
      }));
    }

    renderReport(merged, null, '__demo__', lastPitchHistory, false);
    els.engineBadge.textContent = aiRep.mode || 'Gemini 4 Audio';
    const rem = resp.headers.get('X-RateLimit-Remaining');
    const words = Array.isArray(data.transcriptWords) ? data.transcriptWords : [];
    const calTag = data.calibration?.calibrated ? trVF(' · Decision-2 已校准', ' · Decision-2 Calibrated') : '';
    const wordTag = words.length ? trVF(` · 逐词对齐 ${words.length} 词`, ` · ${words.length} words aligned`) : '';
    const remTag = rem !== null ? trVF(`（今日余 ${rem} 次）`, ` (${rem} left today)`) : '';
    out.textContent = trVF(
      `AI 客观初筛复核已更新 5 维参考${wordTag}${calTag}${remTag}（精细发声根因建议下滑找真人教练听诊）`,
      `AI objective recheck applied to 5D cards${wordTag}${calTag}${remTag}`
    );

    if (wordBar && words.length) {
      wordBar.innerHTML = words.slice(0, 32).map((w) => {
        const safeWord = String(w.word || '').replace(/[<>&"]/g, '');
        const tSec = Number(w.startSec || 0).toFixed(1);
        return `<button type="button" class="vfWordChip" data-seek-sec="${tSec}">${safeWord}<small>${tSec}s</small></button>`;
      }).join('');
      wordBar.querySelectorAll('.vfWordChip').forEach((chip) => {
        chip.addEventListener('click', () => seekAndPlayReportAudio(Number(chip.getAttribute('data-seek-sec'))));
      });
      wordBar.classList.remove('hidden');
    }
  }catch{if(task===cloudJob)out.textContent=trVF('云端暂不可用，当前完整保留本机 5 维声学显微镜报告。','Cloud unavailable. Full local 5D acoustic report remains active.')}
  finally{clearTimeout(timer);if(task===cloudJob){cloudJob=null;button.disabled=false}}
};

els.fileInput?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    if(file.size>50*1024*1024)throw Error(trVF('请选择 50 MB 内的文件','Choose a file below 50 MB'));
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
  els.statusText.textContent = currentLang === 'zh' ? '正在分析示例人声…' : 'Running full 4D analysis on demo vocal...';
  const { arrayBuf, blob } = buildSampleVocalWav();
  await analyzeArrayBuffer(arrayBuf, blob, '__demo__', 'demo_clip');
});

// ======================== 440Hz 音叉 ========================
let refOscCtx = null;
let refOsc = null;
let refRun=0;
function stopRefTone(){
  ++refRun;
  try{refOsc?.stop()}catch{}
  refOsc=null;closeAudioContext(refOscCtx);refOscCtx=null;
  if(els.refToneBtn)els.refToneBtn.textContent=trVF('440Hz 标准音 A3','440Hz A4 Fork');
}
els.refToneBtn?.addEventListener('click', async () => {
  if(refOscCtx){stopRefTone();return}
  ensureAudioSession('playback');const run=++refRun;
  const ctx=refOscCtx=new (window.AudioContext||window.webkitAudioContext)();
  if(!await resumePlaybackContext(ctx)){if(run===refRun){stopRefTone();restoreAudioPending=true;showAudioRecoveryStatus(trVF('音频未启动，请重试或暂用 Safari。','Audio did not start. Retry or use Safari.'))}return}
  if(run!==refRun||ctx!==refOscCtx)return;
  refOsc=ctx.createOscillator();
  const gain=ctx.createGain();
  refOsc.type='sine';refOsc.frequency.value=440.0;
  gain.gain.value=mobilePlayback ? .42 : .28;
  refOsc.connect(gain).connect(ctx.destination);refOsc.start();
  els.refToneBtn.textContent=trVF('⏹ 停止 440Hz','⏹ Stop 440Hz');
});

// ======================== 14 年声乐教练按需展开联系号 + 一键复制（防录屏 OCR 裸露） ========================
const COACH_CONTACT_PARTS = ['199', '6434', '1670'];
const getCoachContactId = () => COACH_CONTACT_PARTS.join('');

// 兼容手机端与桌面端浏览器的安全剪贴板复制
async function copyTextSafe(text) {
  const value = String(text || '').trim();
  if (!value) return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch { /* fallback below */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = value;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, value.length);
    const ok = document.execCommand && document.execCommand('copy');
    ta.remove();
    return Boolean(ok);
  } catch {
    return false;
  }
}

// 组装当前本次 30 秒客观体检摘要，便于用户粘贴发给教练
function buildCoachCheckSummary() {
  const zh = currentLang === 'zh';
  const m = practicalMeasurements(lastReport);
  const rangeStr = practicalRange(m);
  const spanStr = m.low == null ? '' : (zh ? `（${Math.round(m.high - m.low)} 半音）` : ` (${Math.round(m.high - m.low)} semitones)`);
  const holdStr = m.held == null ? '—' : `${m.held.toFixed(1)}s${m.width == null ? '' : (zh ? ` / 波动 ${m.width}¢` : ` / spread ${m.width}¢`)}`;
  const pitchStr = m.within == null ? '—' : `${m.within}%`;
  const centsStr = lastReport?.avgCents == null ? '—' : `${lastReport.avgCents > 0 ? '+' : ''}${lastReport.avgCents}¢`;
  const focusStr = elVF('vFocus')?.textContent?.trim() || '';
  if (zh) {
    return [
      '【VocoFix 30秒声音体检初筛】',
      `识别音域：${rangeStr}${spanStr}`,
      `最长单音：${holdStr}`,
      `音高达标率(±25¢)：${pitchStr}｜平均偏差：${centsStr}`,
      focusStr ? `初筛焦点：${focusStr}` : '',
      '（备注「测音点评」，附 30 秒清唱请求真人语音精修）',
    ].filter(Boolean).join('\n');
  }
  return [
    '[VocoFix 30s Vocal Check Summary]',
    `Detected range: ${rangeStr}${spanStr}`,
    `Longest note: ${holdStr}`,
    `On-pitch (±25¢): ${pitchStr} | Avg offset: ${centsStr}`,
    focusStr ? `Focus: ${focusStr}` : '',
  ].filter(Boolean).join('\n');
}

function bindCoachContactButton(btnId, statusId, codeId, revealRowId) {
  const btn = elVF(btnId);
  const statusEl = elVF(statusId);
  if (!btn) return;
  let resetTimer = 0;
  btn.addEventListener('click', async () => {
    const contactId = getCoachContactId();
    const revealRow = elVF(revealRowId);
    const codeNode = elVF(codeId);
    if (codeNode) codeNode.textContent = contactId;
    if (revealRow) revealRow.hidden = false;
    const ok = await copyTextSafe(contactId);
    const zh = currentLang === 'zh';
    if (ok) {
      btn.classList.add('is-copied');
      btn.textContent = zh
        ? `✓ 已复制导师微信号 ${contactId}`
        : `✓ Copied ${contactId}`;
      if (statusEl) {
        statusEl.textContent = zh
          ? `已复制导师微信号 ${contactId}！添加好友备注「测音点评」，发本页截图 + 30 秒清唱即可预约 5 分钟真人语音精修（体验 ¥49）。`
          : `Contact ${contactId} copied! Add and send your report screenshot + 30s solo clip for a 5-min vocal review.`;
      }
      clearTimeout(resetTimer);
      resetTimer = setTimeout(() => {
        btn.classList.remove('is-copied');
        const langNow = currentLang === 'zh';
        btn.textContent = langNow ? (btn.dataset.zh || btn.textContent) : (btn.dataset.en || btn.textContent);
      }, 4500);
    } else {
      if (codeNode && window.getSelection) {
        const range = document.createRange();
        range.selectNodeContents(codeNode);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
      }
      if (statusEl) {
        statusEl.textContent = zh
          ? `已展开导师微信号 ${contactId}，请长按上方号码复制添加，备注「测音点评」。`
          : `Contact ${contactId} revealed above. Please copy it manually.`;
      }
    }
  });
}

bindCoachContactButton('vfCopyWechatBtn', 'vfCoachCopyStatus', 'vfCoachWechatId', 'vfCoachContactReveal');
bindCoachContactButton('vfModalCopyWechatBtn', 'vfModalCopyStatus', 'vfModalWechatId', 'vfModalContactReveal');

elVF('vfCopySummaryBtn')?.addEventListener('click', async () => {
  const summary = buildCoachCheckSummary();
  const statusEl = elVF('vfCoachCopyStatus');
  const ok = await copyTextSafe(summary);
  const zh = currentLang === 'zh';
  if (statusEl) {
    statusEl.textContent = ok
      ? (zh
        ? '✓ 已复制本次体检摘要，添加教练后直接粘贴发送即可。'
        : '✓ Report summary copied. Paste directly to the coach.')
      : (zh
        ? '请直接截图本页发给教练即可。'
        : 'Please screenshot this report and send it to the coach.');
  }
});

function openWaitlist() {
  els.waitlistModal?.classList.remove('hidden');
  els.waitlistModal?.classList.add('flex');
}
function closeWaitlist() {
  els.waitlistModal?.classList.add('hidden');
  els.waitlistModal?.classList.remove('flex');
  // 每次关闭弹窗自动重新折叠联系号，防录屏误漏
  const row = elVF('vfModalContactReveal');
  if (row) row.hidden = true;
  const st = elVF('vfModalCopyStatus');
  if (st) st.textContent = '';
  elVF('vfModalCopyWechatBtn')?.classList.remove('is-copied');
}
els.unlockPlanBtn?.addEventListener('click', openWaitlist);
els.headerCtaBtn?.addEventListener('click', () => {
  if (currentLang !== 'zh' && !isProActive()) {
    openWaitlist();
    return;
  }
  openWaitlist();
});
els.closeModalBtn?.addEventListener('click', closeWaitlist);
els.waitlistModal?.addEventListener('click', (e) => {
  if (e.target === els.waitlistModal) closeWaitlist();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && els.waitlistModal?.classList.contains('flex')) closeWaitlist();
});

// ======================== 右上角设置弹窗（收纳检查更新 / 真人点评 / 隐私与反馈） ========================
const vfSettingsBtn = elVF('vfSettingsBtn');
const vfSettingsDialog = elVF('vfSettingsDialog');
const vfSettingsClose = elVF('vfSettingsClose');
function openSettingsDialog() {
  if (!vfSettingsDialog) return;
  if (typeof vfSettingsDialog.showModal === 'function') {
    if (!vfSettingsDialog.open) vfSettingsDialog.showModal();
  } else {
    vfSettingsDialog.setAttribute('open', '');
  }
}
function closeSettingsDialog() {
  if (!vfSettingsDialog) return;
  if (typeof vfSettingsDialog.close === 'function') {
    if (vfSettingsDialog.open) vfSettingsDialog.close();
  } else {
    vfSettingsDialog.removeAttribute('open');
  }
  const shareStatus = elVF('vfSettingsShareStatus');
  if (shareStatus) shareStatus.textContent = '';
}
vfSettingsBtn?.addEventListener('click', openSettingsDialog);
vfSettingsClose?.addEventListener('click', closeSettingsDialog);
vfSettingsDialog?.addEventListener('click', (e) => {
  if (e.target === vfSettingsDialog) closeSettingsDialog();
});
elVF('vfSettingsCoachBtn')?.addEventListener('click', () => {
  closeSettingsDialog();
  openWaitlist();
});
elVF('vfSettingsShareBtn')?.addEventListener('click', async () => {
  const shareUrl = 'https://vocofix.hmclab.cn/';
  const zh = currentLang === 'zh';
  const statusEl = elVF('vfSettingsShareStatus');
  const title = zh ? 'VocoFix · 30 秒免费声音体检仪' : 'VocoFix · 30s Free Vocal Check';
  const text = zh ? '清唱 10–30 秒免费客观测音准、音域与长音稳定性：' : 'Free 30s objective pitch, range & stability check:';
  // 手机端优先拉起系统原生分享，桌面或受限环境自动降级为一键复制链接
  if (navigator.share) {
    try {
      await navigator.share({ title, text, url: shareUrl });
      if (statusEl) statusEl.textContent = zh ? '✓ 已调起分享' : '✓ Share sheet opened';
      return;
    } catch (err) {
      if (err && err.name === 'AbortError') return;
    }
  }
  const ok = await copyTextSafe(shareUrl);
  if (statusEl) {
    statusEl.textContent = ok
      ? (zh ? `✓ 已复制分享链接：${shareUrl}` : `✓ Link copied: ${shareUrl}`)
      : (zh ? `请手动复制分享链接：${shareUrl}` : `Copy link manually: ${shareUrl}`);
  }
});

els.waitlistForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = els.leadEmail.value.trim();
  const goal = els.leadGoal.value.trim();
  els.waitlistFeedback.classList.remove('hidden');
  const send=els.waitlistForm.querySelector('button[type=submit]');
  if(send.disabled)return;
  send.disabled=true;els.waitlistFeedback.textContent=trVF('提交中…','Sending…');
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
  try{
    const res=await fetch(LEAD_FORWARD_ENDPOINT,{method:'POST',signal:controller.signal,headers:{'Content-Type':'application/json',Accept:'application/json'},
      body:JSON.stringify({_subject:'VocoFix New Founding Lead ($4.95/mo)',email,plan:'VocoFix Pro $4.95/mo Founding',vocal_goal:goal.slice(0,300),language:currentLang})});
    const body=await res.json();
    if(!res.ok||String(body.success)!=='true')throw Error();
    els.waitlistFeedback.textContent=trVF('候补申请已提交。没有开通订阅或扣费。','Request submitted. No subscription or charge.');
    els.waitlistForm.reset();
  }catch{els.waitlistFeedback.textContent=trVF('未确认提交成功。请重试或用页底反馈邮箱联系。','Submission unconfirmed. Retry or use the feedback email below.')}
  finally{clearTimeout(timer);send.disabled=false}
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
    const fullLabel=btn.querySelector('[data-i18n],[data-zh]').textContent.trim();
    let shortLabel=btn.querySelector('.mobile-label');
    if(!shortLabel) {
      shortLabel=document.createElement('span');
      shortLabel.className='mobile-label';
      shortLabel.setAttribute('aria-hidden','true');
      btn.append(shortLabel);
    }
    shortLabel.textContent=zh ? ({diag:'分析',scales:'开嗓',tools:'工具',warmups:'专项',studio:'棚录',history:'记录'}[btn.dataset.view]||fullLabel)
      : ({diag:'Analyze',scales:'Warm up',tools:'Tools',warmups:'Drills',studio:'Studio',history:'History'})[btn.dataset.view];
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
  if(volocoCtrl?.protectCapture())return false;
  if(isRecording){
    els.statusText.textContent=trVF('请先停止录音并生成报告，再切换页面。','Stop recording before switching tabs.');
    els.recordBtn.scrollIntoView({block:'center'});return false;
  }
  if(pianoCtrl?.isCaptureBusy?.()){elVF('scaleTakeStatus').textContent=trVF('请先结束跟琴录音再切换。','Finish the take before switching.');return false}
  stopMicTest();
  elVF('vfGuidePlay').pause();els.reportAudioPlayer.pause();++playbackRequest;
  stopHistoryAudio();
  window.scrollTo(0,0);
  if (mode !== 'tools' || location.hash) {
    const hash = mode === 'tools' ? '' : '#' + mode;
    window.history.replaceState(null,'',location.pathname+location.search+hash);
  }
  if (tunerActive) stopTuner();
  if (volocoCtrl) volocoCtrl.stopAll();
  if (pianoCtrl) pianoCtrl.stopAll();
  if (metroCtrl) metroCtrl.stop();
  stopRefTone();

  const navMode=mode==='warmups'?'tools':mode;
  if(mode==='scales'||mode==='warmups'){
    switchSubTool(mode);
    mode='tools';
  }else if(mode==='tools'&&(!elVF('warmupsPanel').classList.contains('hidden')||!elVF('scalesPanel').classList.contains('hidden'))){
    switchSubTool('keyboard');
  }
  const panels = {
    diag: document.getElementById('diagPanel'),
    tools: document.getElementById('toolsPanel'),
    history: document.getElementById('historyPanel'),
    studio: document.getElementById('studioPanel'),
  };
  Object.entries(panels).forEach(([k, el]) => {
    if (!el) return;
    el.classList.toggle('hidden', k !== mode);
  });

  if(mode==='history'){renderHistoryList();drawPractice()}
  if(mode==='diag')scrollSelectedTake();

  document.querySelectorAll('.nav-btn').forEach((btn) => {
    const active = btn.dataset.view === navMode;
    btn.classList.toggle('top-tab-active', active);
    if(active) btn.setAttribute('aria-current','page');
    else btn.removeAttribute('aria-current');
  });
}

function switchSubTool(sub) {
  if(isRecording||volocoCtrl?.protectCapture()||pianoCtrl?.isCaptureBusy?.())return;
  elVF('toolSubNav')?.classList.toggle('hidden',sub==='scales');
  if (tunerActive) stopTuner();
  if (volocoCtrl) volocoCtrl.stopAll();
  if (pianoCtrl) pianoCtrl.stopAll();
  if (metroCtrl) metroCtrl.stop();
  stopRefTone();

  if(!elVF('toolsPanel').classList.contains('hidden') && (sub==='warmups'||location.hash==='#warmups')){
    window.history.replaceState(null,'',location.pathname+location.search+(sub==='warmups'?'#warmups':'#tools'));
  }
  const subs = {
    warmups: document.getElementById('warmupsPanel'),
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
    btn.setAttribute('aria-pressed',String(active));
    btn.classList.toggle('sub-pill-active', active);
    btn.classList.toggle('bg-white/[0.03]', !active);
    btn.classList.toggle('text-zinc-300', !active);
  });
}

document.querySelectorAll('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => switchMode(btn.getAttribute('data-view')));
});
// 全端（手机与电脑）默认直进 30 秒声音分析首页，对齐短视频与海外落地承诺；明确的菜单链接仍有效。
const defaultHomeMode=()=>'diag';
function routeFromHash(hash){
  if(['#diag','#check30','#check60'].includes(hash))return 'diag';
  if(['#studio','#warmups','#history','#scales'].includes(hash))return hash.slice(1);
  if(['#tools','#piano'].includes(hash))return 'tools';
  return hash ? null : defaultHomeMode();
}
document.getElementById('brandHomeBtn')?.addEventListener('click', () => {
  const mode=defaultHomeMode();
  if(switchMode(mode)!==false&&mode==='tools')switchSubTool('keyboard');
});
document.querySelectorAll('.subtool-btn').forEach((btn) => {
  btn.addEventListener('click', () => switchSubTool(btn.getAttribute('data-subtool')));
});
document.getElementById('tunerGoDiagBtn')?.addEventListener('click', () => {
  const val = tunerTargetSelect?.value || 'auto';
  if (goalSelect) {
    goalSelect.value = val;
      phoneLabels();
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
  const lo = stdMidiToVocalLabel(tunerMinMidi, currentLang);
  const hi = stdMidiToVocalLabel(tunerMaxMidi, currentLang);
  const octs = ((tunerMaxMidi - tunerMinMidi) / 12).toFixed(1);
  const match = tunerMaxMidi > tunerMinMidi ? classifyVoiceType(tunerMinMidi, tunerMaxMidi) : null;
  tunerSpanText.textContent = match
    ? (zh ? `已测音域 ${lo} – ${hi}（${octs} 八度 · ${match.type}）` : `Detected Range ${lo} – ${hi} (${octs} oct · ${match.type})`)
    : (zh ? `已测音域 ${lo} – ${hi}` : `Detected Range ${lo} – ${hi}`);
}

let tunerWakeHeld = false;
async function startTuner() {
  let phase='input';els.tunerToggleBtn.disabled=true;
  try {
    phase='audio';tunerAudioCtx=primeAudio(true);muteSink(tunerAudioCtx);phase='input';
    tunerStream=await getMic(false);
    if(document.hidden||elVF('pitchPanel').classList.contains('hidden')||elVF('toolsPanel').classList.contains('hidden')){tunerStream.getTracks().forEach(t=>t.stop());closeAudioContext(tunerAudioCtx);ensureAudioSession('playback');return}
    phase='audio';

    await resumeMic(tunerAudioCtx);phase="analysis";
    if(document.hidden||elVF('pitchPanel').classList.contains('hidden')||elVF('toolsPanel').classList.contains('hidden')){tunerActive=true;stopTuner();return}
    const trackDiag = inspectInputTrack(tunerStream, currentLang === 'zh');
    const source = tunerAudioCtx.createMediaStreamSource(tunerStream);
    tunerAnalyser = tunerAudioCtx.createAnalyser();
    tunerAnalyser.fftSize = 4096;
    source.connect(tunerAnalyser);

    tunerActive = true;
    tunerWakeHeld = true;
    holdWakeLock();
    tunerWindow = [];
    pendingNote = null;
    if (tunerToggleText) tunerToggleText.textContent = currentLang === 'zh' ? '停止检测' : 'Stop Detection';
    els.tunerStatus.textContent = trackDiag.warning || trVF('正在监听…','Listening…');

    const buf = new Float32Array(tunerAnalyser.fftSize);
    const tick = () => {
      if (!tunerActive) return;
      tunerAnalyser.getFloatTimeDomainData(buf);
      const prevF = tunerWindow.length ? midiToFreq(tunerWindow[tunerWindow.length - 1]) : 0;
      const { freq } = detectVocalFrame(buf, tunerAudioCtx.sampleRate, prevF);
      if (freq > 0) {
        const rawMidi = freqToMidi(freq);
        if (tunerWindow.length && Math.abs(rawMidi - tunerWindow[tunerWindow.length - 1]) > 0.8) tunerWindow = [rawMidi];
        else { tunerWindow.push(rawMidi); if (tunerWindow.length > 3) tunerWindow.shift(); }
        const midi = medianFilterMidi(tunerWindow);
        const stableFreq = midiToFreq(midi);
        const { cents: nearestCents, rounded } = midiToNoteName(midi);
        const vocalLabel = stdMidiToVocalLabel(rounded, currentLang);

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
    tunerActive=true;stopTuner();
    els.tunerStatus.textContent=micHint(err,currentLang==='zh',phase);
  }finally{els.tunerToggleBtn.disabled=false}
}

function stopTuner() {
  if (!tunerActive) return;
  tunerActive = false;
  if (tunerWakeHeld) { tunerWakeHeld = false; releaseWakeLock(); }
  cancelAnimationFrame(tunerRafId);
  if (tunerStream) tunerStream.getTracks().forEach((t) => t.stop());
  closeAudioContext(tunerAudioCtx);ensureAudioSession('playback');
  if (tunerToggleText) tunerToggleText.textContent = currentLang === 'zh' ? '开始检测' : 'Start Detection';
  els.tunerStatus.textContent = '';
}

els.tunerToggleBtn?.addEventListener('click', () => (tunerActive ? stopTuner() : startTuner()));

// ======================== 初始化全部子模块 ========================
initWarmupsUI();
metroCtrl = initMetronome();
renderHistoryList();
volocoCtrl = initVolocoStudio();
pianoCtrl = initPianoKeyboard({
  encodeWav,
  // 跟琴录音存入练习记录：只用对齐后的纯人声做本机分析（琴声不干扰音准判断），音频保存人声+钢琴混音
  async onSaveScaleTake({ vocal, mixBlob, title }) {
    const history = scanRecording(vocal, detectPitchYIN);
    const metrics = measureTake(history, Math.min(30, vocal.duration), 'mic');
    const report = buildLocalCoachReport(metrics, currentLang, null, null);
    await saveDiagnosisHistory(report, mixBlob, title);
    drawPractice();
  },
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
        phoneLabels();
      playGoalBtn?.classList.toggle('hidden', false);
    }
    switchMode('diag');
  },
});
  setupPractice();
  setupAudioRecovery();
  setupPhone();
  setupPractical();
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
switchMode(routeFromHash(location.hash)||defaultHomeMode());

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
address.value = new URL('./', location.href).href;
copyUrl.onclick = async () => {
  const ok = await copyTextSafe(address.value);
  if (ok) {
    copyUrl.textContent = currentLang === 'zh' ? '✓ 已复制网址' : '✓ Link copied';
  } else {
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
installModal.addEventListener('click', e => { if (e.target === installModal) closeInstallModal(); });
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
  const guides = zh
    ? [
        {
          title: '苹果安装教程',
          body: '复制以下网址 → 打开 Safari → 粘贴并前往 → 分享（箭头一样的图标）→ 查看更多 → 添加到主屏幕。',
        },
        {
          title: '安卓安装教程',
          body: '复制以下网址 → 打开手机浏览器或 Chrome → 粘贴并前往 → 点右上角「⋮」或底部菜单 → 添加到主屏幕 / 安装应用。',
        },
      ]
    : [
        {
          title: 'iPhone / iPad Guide',
          body: 'Open in Safari → tap Share → tap Add to Home Screen → tap Add (enable Open as Web App if shown).',
        },
        {
          title: 'Android Guide',
          body: 'Open in Chrome or system browser → tap ⋮ menu → tap Add to Home screen / Install app → confirm.',
        },
      ];
  installGuideBody.replaceChildren(...guides.map(({ title, body }) => {
    const card = document.createElement('div');
    card.className = 'vfInstallStep';
    const h = document.createElement('strong');
    h.textContent = title;
    const p = document.createElement('p');
    p.textContent = body;
    card.append(h, p);
    return card;
  }));
  copyUrl.textContent = zh ? '复制安装网址' : 'Copy installation link';
  installModal.classList.remove('hidden');
  installModal.classList.add('flex');
  copyUrl.focus();
});

function dateVF(d=new Date()){return [d.getFullYear(),d.getMonth()+1,d.getDate()].join('-')}
function diary(){try{return JSON.parse(localStorage.getItem('vfPracticeDays')||'{}')}catch{return {}}}
function drawPractice(){
  const t=trVF,log=diary(),now=dateVF(),mask=log[now]||0;
  let streak=0,d=new Date();if(mask!==7)d.setDate(d.getDate()-1);
  while(log[dateVF(d)]===7&&streak<36500){streak++;d.setDate(d.getDate()-1)}
  const days=Object.values(log).filter(x=>x===7).length;
  const lines=[t('轻声热身 · 2 分钟','Warm up · 2 min'),t('对照音练习 · 3 分钟','Match pitch · 3 min'),t('录一段并回听 · 2 分钟','Record and replay · 2 min')];
  const daily=elVF('vfDaily');
  daily.innerHTML='<strong>'+t('每天 7 分钟 · 练完勾选','7 minutes · check off after practice')+'</strong>'+lines.map((line,i)=>'<div class="vfLine"><label><input type="checkbox" '+(mask&(1<<i)?'checked':'')+'> '+line+'</label><button>'+t('去练习','Open')+'</button></div>').join('');
  daily.querySelectorAll('input').forEach((item,i)=>item.onchange=()=>{
    const a=diary(),key=dateVF();a[key]=(a[key]||0)^(1<<i);
    try{localStorage.setItem('vfPracticeDays',JSON.stringify(a));drawPractice()}catch{item.checked=!item.checked}
  });
  daily.querySelectorAll('button').forEach((b,i)=>b.onclick=()=>{
    if(i===0)switchMode('warmups');
    else if(i===1){switchMode('tools');switchSubTool('pitch')}
    else switchMode('diag');
  });
  const records=getDiagnosisHistory().filter(r=>r.measurementVersion===4);
  const points=records.filter(r=>Number.isFinite(r.overallScore)&&['最近半音','Nearest semitone'].includes(r.reference)).slice(0,10).reverse();
  const stats=elVF('vfStats');
  stats.innerHTML='<strong>'+t('练习进度','Practice progress')+'</strong><div class="vfProgressGrid">'+[[streak,t('连续天数','Day streak')],[days,t('累计打卡','Days completed')],[Math.round(records.reduce((n,a)=>n+(a.seconds||0),0)),t('已存秒数','Seconds saved')]].map(([value,label])=>'<div><b>'+value+'</b><span>'+label+'</span></div>').join('')+'</div><p class="vfProgressTrend">'+t('最近 10 次自由唱 · ±25 音分达标率（从旧到新）','Last 10 free takes · within ±25 cents, oldest first')+'</p>'+
    (points.length?'<div class="vfBars">'+points.map(r=>'<div><small>'+r.overallScore+'%</small><i style="height:'+Math.max(2,r.overallScore*.75)+'px"></i></div>').join('')+'</div>':t('开启本机保存后，完成自由唱即可查看趋势。','Enable local history and record a free take to see trends.'))+
    '<div class="vfFlex"><button>'+t('清除打卡','Reset check-ins')+'</button></div>';
  stats.querySelector('button').onclick=()=>{if(confirm(t('清除全部打卡？不删除录音。','Clear all check-ins? Recordings stay.'))){localStorage.removeItem('vfPracticeDays');drawPractice()}};
}
function showAudioRecoveryStatus(message){
  const out=elVF('audioRecoveryStatus');out.textContent=message;out.hidden=false;
  clearTimeout(restoreAudioNoticeTimer);restoreAudioNoticeTimer=setTimeout(()=>{out.hidden=true},7000);
}
function canResetAudio(){
  return !isRecording&&!els.recordBtn.disabled&&!tunerActive&&!els.tunerToggleBtn.disabled&&!pianoCtrl?.isCaptureBusy()&&!volocoCtrl?.isCaptureBusy()&&!isWarmupCaptureBusy();
}
function resetIdleAudio(){
  if(!canResetAudio())return false;
  ++playbackRequest;els.reportAudioPlayer.pause();elVF('vfGuidePlay').pause();
  stopMicTest();stopHistoryAudio();resetWarmupPlayback();stopRefTone();
  closeAudioContext(currentMobileTone);currentMobileTone=null;
  pianoCtrl?.resetPlayback();metroCtrl?.resetPlayback();volocoCtrl?.resetPlayback();
  resetPlaybackSession();
  restoreAudioPending=false;return true;
}
function setupAudioRecovery(){
  const installed=isIosStandalone();
  if(!installed)return;
  // 首次打开主屏幕 App（含更新重载）时，下次真实触碰也先恢复一次会话。
  restoreAudioPending=true;
  window.addEventListener('focus',()=>{if(restoreAudioPending&&!document.hidden)resetIdleAudio()});
  // 后台回来时只重建空闲输出，下次实际点击才发声，绝不自动播放或清除录音。
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){restoreAudioPending=true;return}
    if(restoreAudioPending)resetIdleAudio();
  });
  window.addEventListener('pageshow',e=>{if(e.persisted){restoreAudioPending=true;resetIdleAudio()}});
  document.addEventListener('pointerdown',e=>{
    if(restoreAudioPending&&!document.hidden)resetIdleAudio();
  },true);
}

function setupPractice(){
  const v=window.visualViewport;
  function fitKeyboard(){
    if(!v)return;
    const s=document.documentElement.style;
    s.setProperty('--vfHeight',v.height+'px');
    s.setProperty('--vfOffset',v.offsetTop+'px');
  }
  fitKeyboard();v?.addEventListener('resize',fitKeyboard);v?.addEventListener('scroll',fitKeyboard);
  function interrupt(){
    if(isRecording)stopRecording();
    if(tunerActive)stopTuner();
    elVF('vfGuidePlay').pause();els.reportAudioPlayer.pause();++playbackRequest;
    stopMicTest();
  }
  document.addEventListener('visibilitychange',()=>{if(document.hidden)interrupt()});
  window.addEventListener('pagehide',interrupt);
  const t=trVF;
  elVF('vfRemember').checked=localStorage.getItem('vfKeep')==='1';
  elVF('vfRemember').onchange=e=>localStorage.setItem('vfKeep',e.target.checked?'1':'0');
  document.addEventListener('vfHistory',drawPractice);
  window.addEventListener('pageshow',drawPractice);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)drawPractice()});
  const file=elVF('vfGuideFile'),audio=elVF('vfGuidePlay'),info=elVF('vfGuideInfo'),clear=elVF('vfClearGuide');
  audio.addEventListener('play',()=>ensureAudioSession('playback'));
  elVF('vfGuide').onclick=()=>file.click();
  clear.onclick=()=>{
    if(audio.src)URL.revokeObjectURL(audio.src);
    audio.pause();audio.removeAttribute('src');audio.hidden=clear.hidden=true;
    guide=null;info.textContent='';populateGoalSelect();refreshReport();
  };
  file.onchange=async()=>{
    const f=file.files[0];if(!f)return;
    clear.click();file.value='';elVF('vfGuide').disabled=true;
    try{
      if(f.size>50*1024*1024)throw Error();
      const buf=await decodePractice(await f.arrayBuffer());
      const m=measureTake(scanRecording(buf,detectPitchYIN),Math.min(30,buf.duration),'guide');
      if(!m.usable||m.voiced<1)throw Error();
      guide=m;audio.src=URL.createObjectURL(practiceClip(buf));audio.hidden=clear.hidden=false;
      info.textContent=f.name+t(' · 前30秒，按原速跟唱',' · first 30s, match tempo');
      goalSelect.value='auto';populateGoalSelect();refreshReport();
    }catch{info.textContent=t('请选 50 MB 以内、音高清晰的清唱示范','Choose a clear solo guide under 50 MB')}
    finally{elVF('vfGuide').disabled=false}
  };
  els.recordBtn.addEventListener('click',()=>{audio.pause();els.reportAudioPlayer.pause()},{capture:true});
  elVF('vfCard').onclick=async()=>{
    const r=lastReport;if(!r?.comparable)return;
    const c=document.createElement('canvas');c.width=1080;c.height=1260;
    const g=c.getContext('2d'),grad=g.createLinearGradient(0,0,1080,1260);
    grad.addColorStop(0,'#103d59');grad.addColorStop(1,'#101011');g.fillStyle=grad;g.fillRect(0,0,1080,1260);
    function line(str,x,y,size,color='#ffffff'){g.font='bold '+size+'px sans-serif';g.fillStyle=color;g.fillText(str,x,y,940)}
    line('VocoFix',72,115,62,'#67efd0');
    line((activeAudio?'':t('合成示例 · ','Demo · '))+r.reference+'   /   ±25¢',72,235,40);
    line(r.within+'%',60,474,210,'#67efd0');
    line(t('音高达标率','On-pitch frames'),72,557,52);
    const values=lastPitchHistory.map(p=>p.midi).filter(m=>m>0),min=Math.min(...values),max=Math.max(...values);
    g.beginPath();g.strokeStyle='#68dcef';g.lineWidth=7;let pen=false;
    lastPitchHistory.forEach((p,i)=>{if(p.midi<=0){pen=false;return}const x=76+920*i/lastPitchHistory.length,y=799-142*(p.midi-min)/Math.max(max-min,1);if(pen)g.lineTo(x,y);else g.moveTo(x,y);pen=true});g.stroke();
    line(t('平均音分偏差  ','Avg offset  ')+(r.avgCents==null?'—':(r.avgCents>0?'+':'')+r.avgCents+'¢'),72,962,46);
    line(r.acousticStats.durationSec.toFixed(1)+' s',72,1044,48);
    line(t('vocofix.hmclab.cn','x573447800-star.github.io/vocofix/'),72,1175,30,'#67efd0');
    g.fillStyle='#fff';g.fillRect(745,895,296,296);g.fillStyle='#0b2437';
    '11111110110101111000001111111 10000010000100101111001000001 10111010011010100100001011101 10111010111111101000001011101 10111010110010111110001011101 10000010111100000101101000001 11111110101010101010101111111 00000000110010100100100000000 10001011100100001101011111001 00111000110111111010011011111 10100010111001110010101010001 00111000000010000111011101011 00010111000000010101000100010 01111000111100110110011011111 00001010110010010100101011101 11100001010110100110111000011 01010010011110010100100100010 10110101101100011000111011011 00001010011100010110001000101 00111101011110011100000000011 11010111000000110101111111001 00000000100110111110100010001 11111110100001111101101011101 10000010010010100100100010010 10111010110011110101111111001 10111010010101110001100100001 10111010000011011110000101111 10000010011000101111110101011 11111110100100100101100000010'.split(' ').forEach((row,y)=>[...row].forEach((b,x)=>{if(b==='1')g.fillRect(777+x*8,927+y*8,8,8)}));
    const blob=await new Promise(resolve=>c.toBlob(resolve)),image=new File([blob],'VocoFix.png',{type:'image/png'});
    try{if(navigator.canShare?.({files:[image]})){await navigator.share({files:[image]});return}}catch(e){if(e.name==='AbortError')return}
    const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=image.name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000);
    elVF('vfCardStatus').textContent=t('已请求下载卡片，不含录音。','Download requested. No audio included.');
  };
}

function phoneLabels(){
  const playing = els.reportAudioPlayer && !els.reportAudioPlayer.paused && !els.reportAudioPlayer.ended;
  elVF('vfReplay').textContent = playing
    ? trVF('⏹ 停止回听','⏹ Stop')
    : trVF('▶ 原声回放','▶ Original playback');
  elVF('vfReplay').disabled=!els.reportAudioPlayer?.src;
}

// 关闭仅收起结果视图，保留本次会话的编号原声和最后报告；历史保存开关不变。
function dismissReport(){
  if(isRecording||els.recordBtn.disabled||els.reportSection.classList.contains('hidden')||elVF('diagPanel').classList.contains('hidden'))return false;
  ++playbackRequest;
  els.reportAudioPlayer.pause();
  if(cloudJob){cloudJob.abort();cloudJob=null;elVF('vfAI').disabled=false;}
  els.reportSection.classList.add('hidden');
  els.statusText.textContent=trVF('自由录音','Free recording');
  els.statusText.classList.add('freeTitle');
  window.scrollTo(0,0);
  return true;
}
function setupReportDismiss(){
  elVF('vfReportClose').onclick=dismissReport;
  elVF('vfLastReportOpen').onclick=()=>{
    if(!lastReport||isRecording||els.recordBtn.disabled)return;
    if(switchMode('diag')===false)return;
    renderReport(lastReport,null,'__demo__',lastPitchHistory,false);
    window.scrollTo(0,0);
  };
  let pull=null;
  const area=elVF('workArea');
  const eligible=()=>!isRecording&&!els.recordBtn.disabled&&!els.reportSection.classList.contains('hidden')&&!elVF('diagPanel').classList.contains('hidden');
  area.addEventListener('touchstart',e=>{
    pull=null;
    if(!eligible()||window.scrollY>8||e.touches.length!==1||e.target.closest('button,label,input,select,a,textarea,dialog,audio'))return;
    const t=e.touches[0];
    pull={id:t.identifier,x:t.clientX,y:t.clientY,time:performance.now()};
  },{passive:true});
  area.addEventListener('touchmove',e=>{
    if(!pull||!eligible()||e.touches.length!==1){pull=null;return}
    const t=e.touches[0],dx=t.clientX-pull.x,dy=t.clientY-pull.y;
    if(dy< -10||Math.abs(dx)>20&&Math.abs(dx)>Math.abs(dy)){pull=null;return}
    // 只拦截从顶部明确往下拉的关闭手势，普通滚动、回听及其他页面保持原样。
    if(dy>14&&dy>Math.abs(dx)*1.4&&e.cancelable)e.preventDefault();
  },{passive:false});
  area.addEventListener('touchcancel',()=>{pull=null},{passive:true});
  area.addEventListener('touchend',e=>{
    const g=pull;pull=null;
    if(!g||!eligible()||e.touches.length||performance.now()-g.time>1500)return;
    const t=Array.from(e.changedTouches).find(t=>t.identifier===g.id);if(!t)return;
    const dy=t.clientY-g.y,dx=t.clientX-g.x;
    if(dy>=72&&dy>Math.abs(dx)*1.4)dismissReport();
  },{passive:true});
}
function setupPhone(){
  setupReportDismiss();
  new MutationObserver(()=>{
    if(!['自由录音','Free recording'].includes(els.statusText.textContent))els.statusText.classList.remove('freeTitle');
  }).observe(els.statusText,{childList:true});
  elVF('vfReplay').onclick=()=>{
    const player = els.reportAudioPlayer;
    if (player && !player.paused && !player.ended) {
      ++playbackRequest;player.pause();
      phoneLabels();
      return;
    }
    playSelectedTake(0);
  };
  els.reportAudioPlayer?.addEventListener?.('play', phoneLabels);
  els.reportAudioPlayer?.addEventListener?.('pause', phoneLabels);
  els.reportAudioPlayer?.addEventListener?.('ended', phoneLabels);
  window.addEventListener('resize',scrollSelectedTake);
  for(const event of ['loadedmetadata','durationchange','timeupdate','ended'])els.reportAudioPlayer.addEventListener(event,syncTakeProgress);
  elVF('vfTakeSeek').oninput=()=>{
    const player=els.reportAudioPlayer;
    if(Number.isFinite(player.duration)&&player.duration>0)player.currentTime=player.duration*Number(elVF('vfTakeSeek').value)/1000;
  };
  phoneLabels();
}

window.addEventListener('hashchange',()=>{
  if(isRecording)return;
  const mode=routeFromHash(location.hash);
  if(mode&&switchMode(mode)!==false&&mode==='tools')switchSubTool('keyboard');
});
