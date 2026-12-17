import { mobilePlayback, instrumentOutput } from './practice-audio.js?v=139';
// VocoFix — 1:1 复刻参考站「键盘」与「钢琴练声曲」双引擎：
// 1. 独立「键盘」：C1–C3 / C2–C4(默认) / C3–C5 / C4–C6 + 25 键 + 点击浮现「跟唱 X，测音准」联动按钮
// 2. 「钢琴练声曲」：五度/八度/八度高音/十二度 + 高八度圆点(.upper)实时简谱追光条 + 25 键同步亮绿 + 暂停(断点续播)/停止(归零)/录音核对起调
import { isZh } from './i18n.js?v=133';

const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const IS_BLACK = [false, true, false, true, false, false, true, false, true, false, true, false];

// 严格对齐参考站声乐记谱（中央 C = C3 261.63 Hz，A3 = 440.00 Hz）
// 内部 midi 标号沿用标准 MIDI（C3 记谱对应标准 MIDI 60 = 261.63 Hz，A3 记谱对应标准 MIDI 69 = 440.00 Hz）
export function stdMidiToFreq(stdMidi) {
  return 440 * Math.pow(2, (stdMidi - 69) / 12);
}

// 声乐记谱显示名（标准 MIDI 60 -> C3，MIDI 69 -> A3，MIDI 48 -> C2，MIDI 36 -> C1）
export function stdMidiToVocalLabel(stdMidi) {
  const n = NOTE_NAMES[((stdMidi % 12) + 12) % 12];
  const oct = Math.floor(stdMidi / 12) - 2;
  return `${n}${oct}`;
}

const VOCAL_EXERCISES = [
  {
    id: 'five_updown',
    titleZh: '五度',
    titleEn: '5th',
    steps: [
      { n: '1' }, { n: '2' }, { n: '3' }, { n: '4' }, { n: '5' },
      { n: '4' }, { n: '3' }, { n: '2' }, { n: '1' },
    ],
    tipZh: '用「咪」连着唱一遍，上下行保持同样的音量。',
    tipEn: 'Sing smoothly on "mee" up and down at one even volume.',
    pattern: [0, 2, 4, 5, 7, 5, 4, 2, 0],
  },
  {
    id: 'octave_arpeggio',
    titleZh: '八度',
    titleEn: '8th',
    steps: [
      { n: '1' }, { n: '3' }, { n: '5' }, { n: '1', upper: true },
      { n: '5' }, { n: '3' }, { n: '1' },
    ],
    tipZh: '用「呜」把三个音连到高八度，再慢慢唱回来。',
    tipEn: 'Connect all three notes up to the octave on "oo", then descend smoothly.',
    pattern: [0, 4, 7, 12, 7, 4, 0],
  },
  {
    id: 'octave_high_repeat',
    titleZh: '八度高音',
    titleEn: '8th High',
    steps: [
      { n: '1' }, { n: '3' }, { n: '5' },
      { n: '1', upper: true }, { n: '1', upper: true }, { n: '1', upper: true }, { n: '1', upper: true },
      { n: '5' }, { n: '3' }, { n: '1' },
    ],
    tipZh: '高音连续唱四次「呀」，每次起音都轻一点。',
    tipEn: 'Repeat the top octave four times on "yah", keeping each onset light.',
    pattern: [0, 4, 7, 12, 12, 12, 12, 7, 4, 0],
  },
  {
    id: 'twelfth_rossini',
    titleZh: '十二度',
    titleEn: '12th',
    steps: [
      { n: '1' }, { n: '3' }, { n: '5' },
      { n: '1', upper: true }, { n: '3', upper: true }, { n: '5', upper: true },
      { n: '4', upper: true }, { n: '2', upper: true },
      { n: '7' }, { n: '5' }, { n: '4' }, { n: '2' }, { n: '1' },
    ],
    tipZh: '先听一遍下行，再用唇颤音跟琴。跨度大时可以调低起调和终调。',
    tipEn: 'Hear the descent first, then follow with lip trills. Lower the range if needed.',
    pattern: [0, 4, 7, 12, 16, 19, 17, 14, 11, 7, 5, 2, 0],
  },
];

let sharedAudioCtx = null;
function ensureAudioCtx() {
  if (!sharedAudioCtx) sharedAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (sharedAudioCtx.state === 'suspended') sharedAudioCtx.resume();
  return sharedAudioCtx;
}

async function synthPianoNote(stdMidi, holdSec = 1.4, onEnded = null, chord = false) {
  const ctx = ensureAudioCtx();
  if (ctx.state !== 'running') {
    try { await ctx.resume(); } catch {}
  }
  const now = ctx.currentTime;
  const freq = stdMidiToFreq(stdMidi);

  const masterGain = ctx.createGain();
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(Math.min(7500, freq * 8), now);
  filter.frequency.exponentialRampToValueAtTime(Math.max(900, freq * 2.2), now + holdSec * 0.72);

  masterGain.gain.setValueAtTime(0.0001, now);
  if (mobilePlayback) {
    const level = chord ? 0.54 : 1;
    // A little more overtone energy in the bottom octaves for small speakers.
    masterGain.gain.linearRampToValueAtTime(0.88 * level, now + 0.008);
    masterGain.gain.exponentialRampToValueAtTime(0.53 * level, now + Math.min(0.16, holdSec * 0.38));
    masterGain.gain.exponentialRampToValueAtTime(0.20 * level, now + holdSec * 0.73);
  } else {
    masterGain.gain.linearRampToValueAtTime(0.48, now + 0.008);
    masterGain.gain.exponentialRampToValueAtTime(0.22, now + 0.16);
  }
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
    g.gain.value = p.gain * (mobilePlayback && freq < 280 && p.mult > 1 ? 1.22 : 1);
    osc.connect(g).connect(filter);
    if (onEnded && p.mult === 1) osc.onended = onEnded;
    osc.start(now);
    osc.stop(now + holdSec + 0.04);
  });

  filter.connect(masterGain).connect(instrumentOutput(ctx));
}

// 构建 1:1 参考站同款 25 键（15 白 + 10 黑）高颜值大钢琴键盘
function build25KeyPiano(container, startStdMidi, onNoteTrigger) {
  if (!container) return new Map();
  const keyMap = new Map();
  const endStdMidi = startStdMidi + 24;

  const whites = [];
  const blacks = [];
  for (let m = startStdMidi; m <= endStdMidi; m++) {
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
  wrap.className = 'relative select-none h-40 sm:h-48 w-full min-w-[520px] touch-none';

  const whiteRow = document.createElement('div');
  whiteRow.className = 'flex h-full w-full gap-[2px]';
  const whitePct = 100 / whites.length;

  whites.forEach((midi) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('data-midi', String(midi));
    btn.className =
      'piano-white relative flex-1 h-full rounded-b-lg bg-[#fafbfd] hover:bg-[#e6fdf6] text-[#303949] border border-[#28303d]/25 flex flex-col justify-end items-center pb-2.5 transition-all duration-75 cursor-pointer';
    btn.innerHTML = `<span class="text-[12px] font-mono font-semibold text-[#303949] pointer-events-none">${stdMidiToVocalLabel(midi)}</span>`;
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
    const leftPct = (afterWhiteIdx + 1) * whitePct - whitePct * 0.31;
    const widthPct = whitePct * 0.62;
    btn.style.left = `${leftPct}%`;
    btn.style.width = `${widthPct}%`;
    btn.className =
      'piano-black absolute top-0 h-[60%] z-10 rounded-b-md bg-[#141a27] hover:bg-[#202936] border border-white/15 shadow-lg flex flex-col justify-end items-center pb-1.5 transition-all duration-75 cursor-pointer';
    btn.innerHTML = `<span class="text-[10px] font-mono font-semibold text-white/90 pointer-events-none">${stdMidiToVocalLabel(midi)}</span>`;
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

export function initPianoKeyboard({ onMatchPitch, onRecordCheckStart } = {}) {
  // ======================== 1. 独立「键盘」（1:1 复刻参考站 C1–C3 / C2–C4 / C3–C5 / C4–C6 + 跟唱测音准） ========================
  const freeContainer = document.getElementById('freePianoKeysContainer');
  const freePlayedEl = document.getElementById('freePianoActiveNote');
  const matchKeyBtn = document.getElementById('matchKeyPitchBtn');
  const freeRangeBtns = Array.from(document.querySelectorAll('.free-piano-range-btn'));

  let freeStartMidi = 48; // 默认 C2–C4（MIDI 48..72，与参考站完全一致）
  let lastFreeMidi = null;
  let freeKeyMap = new Map();

  const syncFreePlayedText = () => {
    const zh = isZh();
    if (lastFreeMidi === null) {
      if (freePlayedEl) freePlayedEl.textContent = zh ? '25 键 · 点击琴键听音' : '25 keys · Click a key to listen';
      matchKeyBtn?.classList.add('hidden');
      return;
    }
    const label = stdMidiToVocalLabel(lastFreeMidi);
    const hz = stdMidiToFreq(lastFreeMidi).toFixed(2);
    if (freePlayedEl) freePlayedEl.textContent = `${label} · ${hz} Hz`;
    if (matchKeyBtn) {
      matchKeyBtn.textContent = zh ? `跟唱 ${label}，测音准` : `Sing ${label} & Check Pitch`;
      matchKeyBtn.classList.remove('hidden');
    }
  };

  const playFreeKey = (midi) => {
    lastFreeMidi = midi;
    synthPianoNote(midi, 1.5);
    flashKey(freeKeyMap, midi, 260);
    syncFreePlayedText();
  };

  const renderFreePiano = () => {
    freeKeyMap = build25KeyPiano(freeContainer, freeStartMidi, playFreeKey);
    freeRangeBtns.forEach((btn) => {
      const base = Number(btn.getAttribute('data-base'));
      const active = base === freeStartMidi;
      btn.classList.toggle('sub-pill-active', active);
      btn.classList.toggle('bg-white/[0.03]', !active);
      btn.classList.toggle('text-zinc-300', !active);
    });
  };

  freeRangeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      freeStartMidi = Number(btn.getAttribute('data-base')) || 48;
      renderFreePiano();
    });
  });

  matchKeyBtn?.addEventListener('click', () => {
    if (lastFreeMidi !== null && typeof onMatchPitch === 'function') {
      onMatchPitch(lastFreeMidi);
    }
  });

  renderFreePiano();
  syncFreePlayedText();

  // ======================== 2. 「钢琴练声曲」（1:1 复刻参考站全部模块、高八度点与录音核对起调） ========================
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
  const recordCheckBtn = document.getElementById('drillRecordCheckBtn');
  const presetBtns = Array.from(document.querySelectorAll('.scale-preset-range'));

  let selectedExIdx = 0;
  let drillStartMidi = 60;  // C3 (261.63 Hz)
  let drillKeyMap = new Map();
  let customStartMidi = 60; // C3
  let customEndMidi = 67;   // G3
  let currentBpm = Number(bpmInput?.value || 95);
  let sustainOn = sustainCheckbox ? sustainCheckbox.checked : true;

  let isPlaying = false;
  let isPaused = false;
  let timerId = null;
  let playSession = 0;
  const inhaleMs = 500;
  let curRootMidi = customStartMidi;
  let curPhase = 'chord';
  let curStepIdx = 0;
  let activeScoreStep = -1;

  const getEx = () => VOCAL_EXERCISES[selectedExIdx] || VOCAL_EXERCISES[0];
  const getGroupTotal = () => Math.abs(customEndMidi - customStartMidi) + 1;
  const getGroupIndex = (root) => Math.min(getGroupTotal(), Math.abs(root - customStartMidi) + 1);
  const getStepMs = () => Math.round(60000 / Math.max(60, Math.min(180, currentBpm)));

  // C2 (48) 到 C5 (84) 共 37 个半音（1:1 匹配参考站下拉选项）
  const populateKeySelects = () => {
    if (!startKeySelect || !endKeySelect) return;
    const opts = [];
    for (let m = 48; m <= 84; m++) {
      opts.push(`<option value="${m}">${stdMidiToVocalLabel(m)}</option>`);
    }
    const html = opts.join('');
    startKeySelect.innerHTML = html;
    endKeySelect.innerHTML = html;
    startKeySelect.value = String(customStartMidi);
    endKeySelect.value = String(customEndMidi);
  };
  populateKeySelects();

  const computeDrillKeyboardBase = (rootMidi) => {
    if (rootMidi < 60) return 48; // C2–C4
    if (rootMidi >= 72) return 72; // C4–C6
    return 60; // C3–C5
  };

  const renderDrillPiano = () => {
    drillStartMidi = computeDrillKeyboardBase(curRootMidi);
    drillKeyMap = build25KeyPiano(drillPianoContainer, drillStartMidi, (midi) => {
      synthPianoNote(midi, sustainOn ? 1.5 : 0.65);
      flashKey(drillKeyMap, midi, 260);
      if (drillStatusLeft) {
        const zh = isZh();
        drillStatusLeft.textContent = zh
          ? `当前调 ${stdMidiToVocalLabel(curRootMidi)} · ${stdMidiToVocalLabel(midi)} · ${stdMidiToFreq(midi).toFixed(1)} Hz`
          : `Key ${stdMidiToVocalLabel(curRootMidi)} · ${stdMidiToVocalLabel(midi)} · ${stdMidiToFreq(midi).toFixed(1)} Hz`;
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
    drillScoreBar.innerHTML = ex.steps
      .map((st, idx) => {
        const active = idx === activeScoreStep;
        return `<span class="score-step ${st.upper ? 'upper' : ''} ${active ? 'pressed' : ''}">${st.n}</span>`;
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
    const highestNote = stdMidiToVocalLabel(curRootMidi + maxOffset);
    if (drillStatusLeft) {
      if (noteMidi !== null) {
        drillStatusLeft.textContent = zh
          ? `当前调 ${stdMidiToVocalLabel(curRootMidi)} · ${stdMidiToVocalLabel(noteMidi)} · ${stdMidiToFreq(noteMidi).toFixed(1)} Hz`
          : `Key ${stdMidiToVocalLabel(curRootMidi)} · ${stdMidiToVocalLabel(noteMidi)} · ${stdMidiToFreq(noteMidi).toFixed(1)} Hz`;
      } else if (isPaused) {
        drillStatusLeft.textContent = zh
          ? `已暂停于 ${stdMidiToVocalLabel(curRootMidi)}（点击继续）`
          : `Paused at ${stdMidiToVocalLabel(curRootMidi)} (tap Resume)`;
      } else {
        drillStatusLeft.textContent = zh
          ? `当前调 ${stdMidiToVocalLabel(curRootMidi)} · 最高音 ${highestNote}`
          : `Key ${stdMidiToVocalLabel(curRootMidi)} · Peak ${highestNote}`;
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
        playToggleBtn.textContent = zh ? '▶ 继续' : '▶ Resume';
      } else {
        playToggleBtn.textContent = zh ? '▶ 播放' : '▶ Play';
      }
    }
    if (stopResetBtn) {
      stopResetBtn.disabled = !isPlaying && !isPaused;
    }
  };

  const stopDrill = (resetToStart = true) => {
    playSession++;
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

    const session = ++playSession;
    const tick = () => {
      if (!isPlaying) return;
      const stepMs = getStepMs();

      const desiredBase = computeDrillKeyboardBase(curRootMidi);
      if (desiredBase !== drillStartMidi) renderDrillPiano();

      if (curPhase === 'chord') {
        activeScoreStep = -1;
        renderScoreBar();
        const hold = Math.max(0.45, (stepMs / 1000) * 1.15);
        [0, 4, 7].forEach((iv) => {
          // Wait for the final chord tone to finish, including its release.
          synthPianoNote(curRootMidi + iv, hold, iv !== 7 ? null : () => {
            if (!isPlaying || session !== playSession) return;
            curPhase = 'inhale';
            tick();
          }, true);
          flashKey(drillKeyMap, curRootMidi + iv, Math.min(420, stepMs));
        });
        syncStatusAndButtons(curRootMidi);
        curStepIdx = 0;
        return;
      }

      if (curPhase === 'inhale') {
        if (drillStatusLeft) drillStatusLeft.textContent = isZh() ? '吸气 · 0.5 秒' : 'Inhale · 0.5 s';
        timerId = setTimeout(() => {
          if (!isPlaying || session !== playSession) return;
          curPhase = 'notes';
          tick();
        }, inhaleMs);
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
    customStartMidi = Number(startKeySelect.value) || 60;
    stopDrill(true);
    renderDrillPiano();
    syncPresetHighlights();
    syncStatusAndButtons();
  });

  endKeySelect?.addEventListener('change', () => {
    customEndMidi = Number(endKeySelect.value) || 67;
    stopDrill(true);
    syncPresetHighlights();
    syncStatusAndButtons();
  });

  presetBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      customStartMidi = Number(btn.getAttribute('data-start')) || 60;
      customEndMidi = Number(btn.getAttribute('data-end')) || 67;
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
  recordCheckBtn?.addEventListener('click', () => {
    stopDrill(false);
    if (typeof onRecordCheckStart === 'function') {
      onRecordCheckStart(curRootMidi);
    }
  });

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
      syncFreePlayedText();
      renderPatternTabs();
      renderScoreBar();
      syncStatusAndButtons();
    },
  };
}
