// VocoFix — 练声工具双钢琴引擎（100% 复刻参考站极简模块形状）：
// 1. 独立「键盘」：4 档音域快捷切换（C1–C3 / C2–C4 / C3–C5 / C4–C6）+ 25 键零延迟大钢琴
// 2. 「钢琴练声曲」：4 格切换（五度 / 八度 / 八度高音 / 十二度）+ 实时简谱追光高亮条 + 25 键同步亮绿 + 起调/终调与男/标准/女预设 + 速度/延音 + 暂停(断点续播)/停止(归零)
import { isZh } from './i18n.js?v=101';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const IS_BLACK = [false, true, false, true, false, false, true, false, true, false, true, false];

// 保持与声乐记谱一致（C3 = 中央 C 261.6Hz，A3 = 440.0Hz）
function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi + 12 - 69) / 12);
}

function midiToLabel(midi) {
  return `${NOTE_NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}

const VOCAL_EXERCISES = [
  {
    id: 'five_updown',
    titleZh: '五度',
    titleEn: '5th',
    stepsText: ['1', '2', '3', '4', '5', '4', '3', '2', '1'],
    tipZh: '用「咪」连着唱一遍，上下行保持同样的音量。',
    tipEn: 'Sing smoothly on "mee" up and down at one even volume.',
    pattern: [0, 2, 4, 5, 7, 5, 4, 2, 0],
  },
  {
    id: 'octave_arpeggio',
    titleZh: '八度',
    titleEn: '8th',
    stepsText: ['1', '3', '5', '1̇', '5', '3', '1'],
    tipZh: '八度琶音顺滑连音上下行，拉开音域跨度、保持气流不断。',
    tipEn: 'Legato octave arpeggio up and down with steady, unbroken airflow.',
    pattern: [0, 4, 7, 12, 7, 4, 0],
  },
  {
    id: 'octave_high_repeat',
    titleZh: '八度高音',
    titleEn: '8th High',
    stepsText: ['1', '3', '5', '1̇', '1̇', '1̇', '1̇', '5', '3', '1'],
    tipZh: '高音 1̇ 连续轻点 4 次稳住高位置，声音收轻 30% 用气托底。',
    tipEn: 'Lock high placement with 4 light repeated top octave notes on steady air.',
    pattern: [0, 4, 7, 12, 12, 12, 12, 7, 4, 0],
  },
  {
    id: 'twelfth_rossini',
    titleZh: '十二度',
    titleEn: '12th',
    stepsText: ['1', '3', '5', '1̇', '3̇', '5̇', '4̇', '2̇', '7', '5', '4', '2', '1'],
    tipZh: '1.5 八度大琶音上行 + 属七回落，丝滑打通胸声 → 混声 → 头声。',
    tipEn: '1.5-octave Rossini arpeggio up and V7 descent to blend chest, mix & head.',
    pattern: [0, 4, 7, 12, 16, 19, 17, 14, 11, 7, 5, 2, 0],
  },
];

let sharedAudioCtx = null;
function ensureAudioCtx() {
  if (!sharedAudioCtx) sharedAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (sharedAudioCtx.state === 'suspended') sharedAudioCtx.resume();
  return sharedAudioCtx;
}

async function synthPianoNote(midi, holdSec = 1.4) {
  const ctx = ensureAudioCtx();
  if (ctx.state !== 'running') {
    try { await ctx.resume(); } catch {}
  }
  const now = ctx.currentTime;
  const freq = midiToFreq(midi);

  const masterGain = ctx.createGain();
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(Math.min(7500, freq * 8), now);
  filter.frequency.exponentialRampToValueAtTime(Math.max(900, freq * 2.2), now + holdSec * 0.72);

  masterGain.gain.setValueAtTime(0.0001, now);
  masterGain.gain.linearRampToValueAtTime(0.48, now + 0.008);
  masterGain.gain.exponentialRampToValueAtTime(0.22, now + 0.16);
  masterGain.gain.exponentialRampToValueAtTime(0.0008, now + holdSec);

  [
    { mult: 1, type: 'triangle', gain: 0.72 },
    { mult: 2, type: 'sine', gain: 0.28 },
    { mult: 3, type: 'sine', gain: 0.11 },
    { mult: 4, type: 'sine', gain: 0.05 },
  ].forEach((p) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = p.type;
    osc.frequency.setValueAtTime(freq * p.mult, now);
    g.gain.value = p.gain;
    osc.connect(g).connect(filter);
    osc.start(now);
    osc.stop(now + holdSec + 0.04);
  });

  filter.connect(masterGain).connect(ctx.destination);
}

// 通用高颜值 25 键（2 八度）钢琴键盘构建器（无任何电脑字母杂字，仅清爽音名，按下同步亮薄荷绿）
function build25KeyPiano(container, startOctave, onNoteTrigger) {
  if (!container) return new Map();
  const keyMap = new Map();
  const startMidi = (startOctave + 1) * 12; // e.g., oct 3 -> MIDI 48 (C3)
  const endMidi = startMidi + 24;           // 25 键含最高 C

  const whites = [];
  const blacks = [];
  for (let m = startMidi; m <= endMidi; m++) {
    if (IS_BLACK[m % 12]) {
      blacks.push({ midi: m, afterWhiteIdx: whites.length - 1 });
    } else {
      whites.push(m);
    }
  }

  let dragging = false;
  window.addEventListener('mouseup', () => { dragging = false; });

  container.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'relative select-none h-40 sm:h-44 w-full touch-none';

  const whiteRow = document.createElement('div');
  whiteRow.className = 'flex h-full w-full gap-[2px]';
  const whitePct = 100 / whites.length;

  whites.forEach((midi) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('data-midi', String(midi));
    btn.className =
      'piano-white relative flex-1 h-full rounded-b-lg bg-gradient-to-b from-white to-zinc-100 hover:from-[#ECFDF5] hover:to-[#D1FAE5] text-zinc-700 border border-zinc-300/80 shadow-sm flex flex-col justify-end items-center pb-2.5 transition-all duration-75 cursor-pointer';
    btn.innerHTML = `<span class="text-[11px] font-mono font-bold text-zinc-700 pointer-events-none">${midiToLabel(midi)}</span>`;
    btn.addEventListener('mousedown', (e) => { e.preventDefault(); dragging = true; onNoteTrigger(midi); });
    btn.addEventListener('mouseenter', () => { if (dragging) onNoteTrigger(midi); });
    btn.addEventListener('touchstart', (e) => { e.preventDefault(); onNoteTrigger(midi); }, { passive: false });
    whiteRow.appendChild(btn);
    keyMap.set(midi, btn);
  });
  wrap.appendChild(whiteRow);

  blacks.forEach(({ midi, afterWhiteIdx }) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('data-midi', String(midi));
    const leftPct = (afterWhiteIdx + 1) * whitePct - whitePct * 0.34;
    const widthPct = whitePct * 0.68;
    btn.style.left = `${leftPct}%`;
    btn.style.width = `${widthPct}%`;
    btn.className =
      'piano-black absolute top-0 h-[58%] z-10 rounded-b-md bg-gradient-to-b from-[#1A2230] to-[#0B1018] hover:from-[#263247] hover:to-[#131B29] border border-white/15 shadow-lg flex flex-col justify-end items-center pb-1.5 transition-all duration-75 cursor-pointer';
    btn.innerHTML = `<span class="text-[9px] font-mono font-semibold text-zinc-300 pointer-events-none">${midiToLabel(midi)}</span>`;
    btn.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); dragging = true; onNoteTrigger(midi); });
    btn.addEventListener('mouseenter', () => { if (dragging) onNoteTrigger(midi); });
    btn.addEventListener('touchstart', (e) => { e.preventDefault(); e.stopPropagation(); onNoteTrigger(midi); }, { passive: false });
    wrap.appendChild(btn);
    keyMap.set(midi, btn);
  });

  container.appendChild(wrap);
  return keyMap;
}

function flashKey(keyMap, midi, ms = 260) {
  const el = keyMap.get(midi);
  if (!el) return;
  el.classList.add('piano-key-active');
  setTimeout(() => el.classList.remove('piano-key-active'), ms);
}

export function initPianoKeyboard() {
  // ======================== 1. 独立「键盘」子工具（4 档音域快捷胶囊 + 25 键自由弹奏） ========================
  const freeContainer = document.getElementById('freePianoKeysContainer');
  const freeActiveNoteEl = document.getElementById('freePianoActiveNote');
  const freeRangeBtns = Array.from(document.querySelectorAll('.free-piano-range-btn'));
  let freeBaseOctave = 3; // 默认 C3–C5
  let freeKeyMap = new Map();

  const playFreeKey = (midi) => {
    synthPianoNote(midi, 1.5);
    flashKey(freeKeyMap, midi, 260);
    if (freeActiveNoteEl) {
      freeActiveNoteEl.textContent = `${midiToLabel(midi)} · ${midiToFreq(midi).toFixed(1)} Hz`;
    }
  };

  const renderFreePiano = () => {
    freeKeyMap = build25KeyPiano(freeContainer, freeBaseOctave, playFreeKey);
    freeRangeBtns.forEach((btn) => {
      const oct = Number(btn.getAttribute('data-oct'));
      const active = oct === freeBaseOctave;
      btn.classList.toggle('sub-pill-active', active);
      btn.classList.toggle('bg-white/[0.03]', !active);
      btn.classList.toggle('text-zinc-300', !active);
    });
  };

  freeRangeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      freeBaseOctave = Number(btn.getAttribute('data-oct')) || 3;
      renderFreePiano();
    });
  });
  renderFreePiano();

  // ======================== 2. 「钢琴练声曲」子工具（100% 复刻参考站模块形状 + 实时简谱追光） ========================
  const drillPatternTabs = document.getElementById('drillPatternTabs');
  const drillScoreBar = document.getElementById('drillScoreBar');
  const drillTipEl = document.getElementById('drillTipText');
  const drillPianoContainer = document.getElementById('pianoKeysContainer');
  const drillStatusLeft = document.getElementById('drillStatusLeft');
  const drillStatusRight = document.getElementById('drillStatusRight');
  const startKeySelect = document.getElementById('vocalScaleStartKey');
  const endKeySelect = document.getElementById('vocalScaleEndKey');
  const bpmInput = document.getElementById('vocalScaleBpm');
  const bpmValEl = document.getElementById('vocalScaleBpmVal');
  const sustainCheckbox = document.getElementById('drillSustainCheckbox');
  const playToggleBtn = document.getElementById('pianoScaleBtn');
  const stopResetBtn = document.getElementById('drillStopResetBtn');
  const presetBtns = Array.from(document.querySelectorAll('.scale-preset-range'));

  let selectedExIdx = 0;
  let drillBaseOctave = 3;
  let drillKeyMap = new Map();
  let customStartMidi = 48; // C3
  let customEndMidi = 55;   // G3
  let currentBpm = Number(bpmInput?.value || 95);
  let sustainOn = sustainCheckbox ? sustainCheckbox.checked : true;

  // 播放状态与断点续播记忆
  let isPlaying = false;
  let isPaused = false;
  let timerId = null;
  let curRootMidi = customStartMidi;
  let curPhase = 'chord';
  let curStepIdx = 0;
  let activeScoreStep = -1;

  const getEx = () => VOCAL_EXERCISES[selectedExIdx] || VOCAL_EXERCISES[0];
  const getGroupTotal = () => Math.abs(customEndMidi - customStartMidi) + 1;
  const getGroupIndex = (root) => Math.min(getGroupTotal(), Math.abs(root - customStartMidi) + 1);
  const getStepMs = () => Math.round(60000 / Math.max(60, Math.min(180, currentBpm)));

  const populateKeySelects = () => {
    if (!startKeySelect || !endKeySelect) return;
    const opts = [];
    for (let m = 36; m <= 72; m++) {
      opts.push(`<option value="${m}">${midiToLabel(m)}</option>`);
    }
    const html = opts.join('');
    startKeySelect.innerHTML = html;
    endKeySelect.innerHTML = html;
    startKeySelect.value = String(customStartMidi);
    endKeySelect.value = String(customEndMidi);
  };
  populateKeySelects();

  const renderDrillPiano = () => {
    const desiredOct = Math.max(2, Math.min(4, Math.floor(curRootMidi / 12) - 1));
    drillBaseOctave = desiredOct;
    drillKeyMap = build25KeyPiano(drillPianoContainer, drillBaseOctave, (midi) => {
      synthPianoNote(midi, sustainOn ? 1.5 : 0.55);
      flashKey(drillKeyMap, midi, 260);
      if (drillStatusLeft) {
        const zh = isZh();
        drillStatusLeft.textContent = zh
          ? `当前调 ${midiToLabel(curRootMidi)} · ${midiToLabel(midi)} · ${midiToFreq(midi).toFixed(1)} Hz`
          : `Key ${midiToLabel(curRootMidi)} · ${midiToLabel(midi)} · ${midiToFreq(midi).toFixed(1)} Hz`;
      }
    });
  };

  const renderPatternTabs = () => {
    if (!drillPatternTabs) return;
    const zh = isZh();
    drillPatternTabs.innerHTML = VOCAL_EXERCISES.map((ex, idx) => {
      const active = idx === selectedExIdx;
      return `<button type="button" data-ex-idx="${idx}" class="drill-pattern-btn flex-1 py-2.5 px-3 rounded-xl border text-xs sm:text-sm font-semibold transition cursor-pointer ${
        active
          ? 'sub-pill-active'
          : 'bg-white/[0.02] hover:bg-white/[0.05] text-zinc-300 border-white/[0.08]'
      }">${zh ? ex.titleZh : ex.titleEn}</button>`;
    }).join('');

    drillPatternTabs.querySelectorAll('.drill-pattern-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedExIdx = Number(btn.getAttribute('data-ex-idx')) || 0;
        stopDrill(true);
        renderAllDrillUI();
      });
    });
  };

  const renderScoreBar = () => {
    if (!drillScoreBar) return;
    const ex = getEx();
    drillScoreBar.innerHTML = ex.stepsText
      .map((num, idx) => {
        const active = idx === activeScoreStep;
        return `<span class="min-w-[30px] sm:min-w-[36px] h-9 px-2 rounded-lg font-mono text-sm sm:text-base font-bold inline-flex items-center justify-center transition-all duration-100 ${
          active
            ? 'bg-[#61EFCA] text-[#06211B] shadow-[0_0_16px_rgba(97,239,202,0.5)] scale-105'
            : 'text-zinc-200'
        }">${num}</span>`;
      })
      .join('');
    if (drillTipEl) {
      drillTipEl.textContent = isZh() ? ex.tipZh : ex.tipEn;
    }
  };

  const syncPresetHighlights = () => {
    presetBtns.forEach((btn) => {
      const s = Number(btn.getAttribute('data-start'));
      const e = Number(btn.getAttribute('data-end'));
      const active = s === customStartMidi && e === customEndMidi;
      btn.classList.toggle('sub-pill-active', active);
      btn.classList.toggle('bg-white/[0.03]', !active);
      btn.classList.toggle('text-zinc-300', !active);
    });
  };

  const syncStatusAndButtons = (noteMidi = null) => {
    const zh = isZh();
    const ex = getEx();
    const maxOffset = Math.max(...ex.pattern);
    const highestNote = midiToLabel(curRootMidi + maxOffset);
    if (drillStatusLeft) {
      if (noteMidi !== null) {
        drillStatusLeft.textContent = zh
          ? `当前调 ${midiToLabel(curRootMidi)} · ${midiToLabel(noteMidi)} · ${midiToFreq(noteMidi).toFixed(1)} Hz`
          : `Key ${midiToLabel(curRootMidi)} · ${midiToLabel(noteMidi)} · ${midiToFreq(noteMidi).toFixed(1)} Hz`;
      } else if (isPaused) {
        drillStatusLeft.textContent = zh
          ? `已暂停于 ${midiToLabel(curRootMidi)}（点击继续）`
          : `Paused at ${midiToLabel(curRootMidi)} (tap Resume)`;
      } else {
        drillStatusLeft.textContent = zh
          ? `当前调 ${midiToLabel(curRootMidi)} · 最高音 ${highestNote}`
          : `Key ${midiToLabel(curRootMidi)} · Peak ${highestNote}`;
      }
    }
    if (drillStatusRight) {
      drillStatusRight.textContent = zh
        ? `${getGroupIndex(curRootMidi)} / ${getGroupTotal()} 组`
        : `Set ${getGroupIndex(curRootMidi)} / ${getGroupTotal()}`;
    }
    if (playToggleBtn) {
      if (isPlaying) {
        playToggleBtn.textContent = zh ? '暂停' : 'Pause';
      } else if (isPaused) {
        playToggleBtn.textContent = zh ? '▶ 继续示范' : '▶ Resume';
      } else {
        playToggleBtn.textContent = zh ? '▶ 播放示范' : '▶ Play Demo';
      }
    }
    if (stopResetBtn) {
      stopResetBtn.disabled = !isPlaying && !isPaused;
    }
  };

  const stopDrill = (resetToStart = true) => {
    clearTimeout(timerId);
    timerId = null;
    isPlaying = false;
    if (resetToStart) {
      isPaused = false;
      curRootMidi = customStartMidi;
      curPhase = 'chord';
      curStepIdx = 0;
      activeScoreStep = -1;
    } else {
      isPaused = true;
    }
    renderScoreBar();
    syncStatusAndButtons();
  };

  const startOrPauseDrill = () => {
    if (isPlaying) {
      // 暂停但保留断点（再次点击从停下的位置无缝续播）
      stopDrill(false);
      return;
    }

    const ex = getEx();
    if (!isPaused) {
      curRootMidi = customStartMidi;
      curPhase = 'chord';
      curStepIdx = 0;
    }
    isPlaying = true;
    isPaused = false;
    renderDrillPiano();
    syncStatusAndButtons();

    const tick = () => {
      if (!isPlaying) return;
      const stepMs = getStepMs();

      // 必要时自动切八度让当前弹奏音始终落入琴键视野
      const desiredOct = Math.max(2, Math.min(4, Math.floor(curRootMidi / 12) - 1));
      if (desiredOct !== drillBaseOctave) renderDrillPiano();

      if (curPhase === 'chord') {
        activeScoreStep = -1;
        renderScoreBar();
        const hold = Math.max(0.45, (stepMs / 1000) * 1.15);
        [0, 4, 7].forEach((iv) => {
          synthPianoNote(curRootMidi + iv, hold);
          flashKey(drillKeyMap, curRootMidi + iv, Math.min(420, stepMs));
        });
        syncStatusAndButtons(curRootMidi);
        curPhase = 'notes';
        curStepIdx = 0;
        timerId = setTimeout(tick, Math.round(stepMs * 1.45));
        return;
      }

      if (curStepIdx < ex.pattern.length) {
        const noteMidi = curRootMidi + ex.pattern[curStepIdx];
        const hold = sustainOn ? Math.max(0.36, (stepMs / 1000) * 1.18) : Math.max(0.24, (stepMs / 1000) * 0.72);
        activeScoreStep = curStepIdx;
        renderScoreBar();
        synthPianoNote(noteMidi, hold);
        flashKey(drillKeyMap, noteMidi, Math.max(180, stepMs - 40));
        syncStatusAndButtons(noteMidi);
        curStepIdx++;
        timerId = setTimeout(tick, stepMs);
      } else {
        activeScoreStep = -1;
        renderScoreBar();
        if (customStartMidi === customEndMidi) {
          curRootMidi = customStartMidi;
        } else if (customEndMidi > customStartMidi) {
          curRootMidi = curRootMidi >= customEndMidi ? customStartMidi : curRootMidi + 1;
        } else {
          curRootMidi = curRootMidi <= customEndMidi ? customStartMidi : curRootMidi - 1;
        }
        curPhase = 'chord';
        curStepIdx = 0;
        timerId = setTimeout(tick, Math.round(stepMs * 1.25));
      }
    };

    tick();
  };

  startKeySelect?.addEventListener('change', () => {
    customStartMidi = Number(startKeySelect.value) || 48;
    stopDrill(true);
    renderDrillPiano();
    syncPresetHighlights();
    syncStatusAndButtons();
  });

  endKeySelect?.addEventListener('change', () => {
    customEndMidi = Number(endKeySelect.value) || 55;
    stopDrill(true);
    syncPresetHighlights();
    syncStatusAndButtons();
  });

  presetBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      customStartMidi = Number(btn.getAttribute('data-start')) || 48;
      customEndMidi = Number(btn.getAttribute('data-end')) || 55;
      if (startKeySelect) startKeySelect.value = String(customStartMidi);
      if (endKeySelect) endKeySelect.value = String(customEndMidi);
      stopDrill(true);
      renderDrillPiano();
      syncPresetHighlights();
      syncStatusAndButtons();
    });
  });

  bpmInput?.addEventListener('input', () => {
    currentBpm = Number(bpmInput.value) || 95;
    if (bpmValEl) bpmValEl.textContent = `${currentBpm} BPM`;
  });

  sustainCheckbox?.addEventListener('change', () => {
    sustainOn = Boolean(sustainCheckbox.checked);
  });

  playToggleBtn?.addEventListener('click', startOrPauseDrill);
  stopResetBtn?.addEventListener('click', () => stopDrill(true));

  const renderAllDrillUI = () => {
    renderPatternTabs();
    renderScoreBar();
    renderDrillPiano();
    syncPresetHighlights();
    syncStatusAndButtons();
  };
  renderAllDrillUI();

  return {
    stopAll() {
      stopDrill(false);
    },
    syncLang() {
      renderPatternTabs();
      renderScoreBar();
      syncStatusAndButtons();
    },
  };
}
