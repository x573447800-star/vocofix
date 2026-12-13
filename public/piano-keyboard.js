// VocalCheck — 库乐队风格交互式大钢琴键盘（零延迟 Web Audio 钢琴合成 + 滑奏 + 电脑键盘 + 5 度自动练声音阶）
import { isZh } from './i18n.js?v=96';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const IS_BLACK = [false, true, false, true, false, false, true, false, true, false, true, false];

// 电脑键盘映射到当前 2 个八度的前 13 个半音（C 到高八度 C）
const KEYBOARD_MAP = {
  a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11, k: 12,
  o: 13, l: 14, p: 15, ';': 16,
};
const SEMI_TO_KEY = Object.fromEntries(Object.entries(KEYBOARD_MAP).map(([k, v]) => [v, k.toUpperCase()]));

// 对齐 Yamaha / 声乐常用记谱（C3 = 中央 C 261.6Hz，A3 = 440.0Hz）
function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi + 12 - 69) / 12);
}

function midiToLabel(midi) {
  return `${NOTE_NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
}

export function initPianoKeyboard() {
  const container = document.getElementById('pianoKeysContainer');
  const octDownBtn = document.getElementById('pianoOctDown');
  const octUpBtn = document.getElementById('pianoOctUp');
  const octLabel = document.getElementById('pianoOctLabel');
  const sustainBtn = document.getElementById('pianoSustainBtn');
  const scaleBtn = document.getElementById('pianoScaleBtn');
  const activeNoteEl = document.getElementById('pianoActiveNote');
  if (!container) return;

  let baseOctave = 3; // 默认显示 C3 – C5（最适合人声定调与练声）
  let sustainOn = true;
  let audioCtx = null;
  let isMouseDown = false;
  let scaleTimer = null;
  let scaleRunning = false;
  const activeKeyEls = new Map(); // midi -> DOM element

  const ensureCtx = () => {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  };

  // 温暖逼真的大钢琴音色合成（基频 + 2/3/4 次泛音 + 琴槌起音低通包络）
  const playPianoNote = (midi, durationHint = null) => {
    const ctx = ensureCtx();
    const now = ctx.currentTime;
    const freq = midiToFreq(midi);
    const hold = durationHint ?? (sustainOn ? 1.85 : 0.55);

    const masterGain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    // 模拟钢琴击弦瞬间明亮、随后高频自然衰减的真实物理特性
    filter.frequency.setValueAtTime(Math.min(7500, freq * 8), now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(900, freq * 2.2), now + hold * 0.7);

    // 柔和起音 + 自然指数衰减
    masterGain.gain.setValueAtTime(0.0001, now);
    masterGain.gain.linearRampToValueAtTime(0.32, now + 0.008);
    masterGain.gain.exponentialRampToValueAtTime(0.14, now + 0.16);
    masterGain.gain.exponentialRampToValueAtTime(0.0008, now + hold);

    // 3 组泛音振荡器叠加出温暖原声钢琴质感
    const partials = [
      { mult: 1, type: 'triangle', gain: 0.72 },
      { mult: 2, type: 'sine', gain: 0.28 },
      { mult: 3, type: 'sine', gain: 0.11 },
      { mult: 4, type: 'sine', gain: 0.05 },
    ];

    partials.forEach((p) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = p.type;
      osc.frequency.setValueAtTime(freq * p.mult, now);
      g.gain.value = p.gain;
      osc.connect(g).connect(filter);
      osc.start(now);
      osc.stop(now + hold + 0.04);
    });

    filter.connect(masterGain).connect(ctx.destination);

    // 视觉按压反馈 + 顶部与极简右侧栏大字音名显示
    const label = midiToLabel(midi);
    if (activeNoteEl) activeNoteEl.textContent = `${label} · ${freq.toFixed(1)} Hz`;
    const minNoteEl = document.getElementById('pianoMinimalNote');
    if (minNoteEl) minNoteEl.textContent = label;

    const el = activeKeyEls.get(midi);
    if (el) {
      el.classList.add('piano-key-active');
      clearTimeout(el._releaseTimer);
      el._releaseTimer = setTimeout(() => el.classList.remove('piano-key-active'), 240);
    }
  };

  // 渲染 2 个完整八度 + 顶音 C（共 25 键：15 个白键 + 10 个黑键）
  const renderKeys = () => {
    const startMidi = (baseOctave + 1) * 12; // C3 = 48
    const totalSemis = 25;
    activeKeyEls.clear();

    if (octLabel) {
      octLabel.textContent = `C${baseOctave} – C${baseOctave + 2}`;
    }

    const whiteNotes = [];
    const blackNotes = [];
    for (let s = 0; s < totalSemis; s++) {
      const midi = startMidi + s;
      const pc = midi % 12;
      if (IS_BLACK[pc]) {
        blackNotes.push({ midi, semi: s, whiteIndex: whiteNotes.length - 1 });
      } else {
        whiteNotes.push({ midi, semi: s });
      }
    }

    const whiteCount = whiteNotes.length; // 15
    container.innerHTML = '';

    // 渲染白键层
    const whiteRow = document.createElement('div');
    whiteRow.className = 'relative flex w-full h-48 sm:h-56 select-none touch-none';

    whiteNotes.forEach(({ midi, semi }) => {
      const keyBtn = document.createElement('button');
      keyBtn.type = 'button';
      keyBtn.dataset.midi = String(midi);
      keyBtn.className =
        'piano-white relative flex-1 h-full bg-gradient-to-b from-zinc-100 via-white to-zinc-200 border-r border-zinc-300 first:rounded-bl-xl last:rounded-br-xl last:border-r-0 flex flex-col justify-end items-center pb-2.5 text-zinc-700 hover:bg-orange-50 transition-transform duration-75 cursor-pointer';
      keyBtn.innerHTML =
        midi % 12 === 0
          ? `<span class="text-[10px] font-mono font-semibold text-[#FF9500]/90">${midiToLabel(midi)}</span>`
          : '';
      keyBtn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        isMouseDown = true;
        playPianoNote(midi);
      });
      keyBtn.addEventListener('pointerenter', () => {
        if (isMouseDown) playPianoNote(midi);
      });
      whiteRow.appendChild(keyBtn);
      activeKeyEls.set(midi, keyBtn);
    });

    // 渲染黑键层（精确定位在对应白键右边界）
    blackNotes.forEach(({ midi, semi, whiteIndex }) => {
      const keyBtn = document.createElement('button');
      keyBtn.type = 'button';
      keyBtn.dataset.midi = String(midi);
      const leftPct = ((whiteIndex + 1) / whiteCount) * 100;
      const widthPct = (0.64 / whiteCount) * 100;
      keyBtn.style.left = `${leftPct - widthPct / 2}%`;
      keyBtn.style.width = `${widthPct}%`;
      keyBtn.className =
        'piano-black absolute top-0 h-[62%] z-20 rounded-b-lg bg-gradient-to-b from-zinc-800 via-zinc-900 to-black border border-zinc-950 shadow-lg flex flex-col justify-end items-center pb-2 text-zinc-400 hover:from-zinc-700 cursor-pointer';
      keyBtn.innerHTML = '';
      keyBtn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        isMouseDown = true;
        playPianoNote(midi);
      });
      keyBtn.addEventListener('pointerenter', (e) => {
        e.stopPropagation();
        if (isMouseDown) playPianoNote(midi);
      });
      whiteRow.appendChild(keyBtn);
      activeKeyEls.set(midi, keyBtn);
    });

    container.appendChild(whiteRow);
  };

  window.addEventListener('pointerup', () => { isMouseDown = false; });

  // 电脑键盘弹奏（仅在钢琴面板可见且未聚焦输入框时生效）
  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    const panel = document.getElementById('pianoPanel');
    if (!panel || panel.classList.contains('hidden')) return;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
    const semi = KEYBOARD_MAP[e.key.toLowerCase()];
    if (semi !== undefined) {
      const startMidi = (baseOctave + 1) * 12;
      playPianoNote(startMidi + semi);
    }
  });

  octDownBtn?.addEventListener('click', () => {
    if (baseOctave > 2) { baseOctave--; renderKeys(); }
  });
  octUpBtn?.addEventListener('click', () => {
    if (baseOctave < 4) { baseOctave++; renderKeys(); }
  });

  const syncSustainBtn = () => {
    if (!sustainBtn) return;
    const zh = isZh();
    sustainBtn.textContent = zh
      ? (sustainOn ? '延音踏板：开' : '延音踏板：关')
      : (sustainOn ? 'Sustain: ON' : 'Sustain: OFF');
    sustainBtn.className = sustainOn
      ? 'px-3.5 py-2 rounded-xl bg-emerald-500/20 text-emerald-300 border border-emerald-500/35 text-xs font-semibold transition'
      : 'px-3.5 py-2 rounded-xl bg-white/[0.05] text-zinc-400 border border-white/[0.08] text-xs font-semibold transition';
  };

  sustainBtn?.addEventListener('click', () => {
    sustainOn = !sustainOn;
    syncSustainBtn();
  });

// 3 条核心上下行练声曲（五度 / 八度 / 十二度），支持实时 BPM 速度调节与半音阶自动爬升
const VOCAL_EXERCISES = [
  {
    id: 'five_updown',
    titleZh: '五度',
    titleEn: '5th',
    tagZh: '上下行',
    tagEn: 'Legato',
    notation: '1 - 2 - 3 - 4 - 5 - 4 - 3 - 2 - 1',
    tipZh: '基础开嗓与气息连贯，慢速稳住音准。',
    tipEn: 'Essential warmup for smooth airflow and steady pitch.',
    pattern: [0, 2, 4, 5, 7, 5, 4, 2, 0],
    maxTranspose: 8,
  },
  {
    id: 'octave_staccato',
    titleZh: '八度',
    titleEn: '8th',
    tagZh: '八度琶音',
    tagEn: 'Octave',
    notation: '1 - 3 - 5 - i - 5 - 3 - 1',
    tipZh: '八度大琶音连音上下行，拉开音域跨度、稳住气息支撑、防高音挤卡。',
    tipEn: 'Smooth octave arpeggio up and down to expand range with steady breath support.',
    pattern: [0, 4, 7, 12, 7, 4, 0],
    maxTranspose: 7,
  },
  {
    id: 'octave_high_repeat',
    titleZh: '八度高音',
    titleEn: '8th High Repeat',
    tagZh: '高音稳固',
    tagEn: 'High Hold',
    notation: '1 - 3 - 5 - 1̇ - 1̇ - 1̇ - 1̇ - 5 - 3 - 1',
    tipZh: '顶部高音连续 4 次重复稳住高位置，训练高音轻松闭合与气息托底。',
    tipEn: 'Four repeated top octave notes to lock high placement and effortless breath support.',
    pattern: [0, 4, 7, 12, 12, 12, 12, 7, 4, 0],
    maxTranspose: 7,
  },
  {
    id: 'twelfth_updown',
    titleZh: '十二度',
    titleEn: '12th',
    tagZh: '罗西尼',
    tagEn: 'Rossini',
    notation: '1 - 3 - 5 - 1̇ - 3̇ - 5̇ - 4̇ - 2̇ - 7 - 5 - 4 - 2 - 1',
    tipZh: '主和弦上行 1.5 八度 + 属七琶音回落，打通胸声 → 混声 → 头声全音域。',
    tipEn: '1.5-octave major arpeggio up & V7 descent to bridge chest, mix, and head voice.',
    pattern: [0, 4, 7, 12, 16, 19, 17, 14, 11, 7, 5, 2, 0],
    maxTranspose: 6,
  },
];

  // 练声曲示范播放器（支持自定义起调→终调音域 + 主和弦定调起音 + 实时 BPM 调速 + 琴键实时高亮）
  let activeExerciseId = null;
  const scalesGrid = document.getElementById('vocalScalesGrid');
  const nowPlayingEl = document.getElementById('vocalScaleNowPlaying');
  const bpmInput = document.getElementById('vocalScaleBpm');
  const bpmValEl = document.getElementById('vocalScaleBpmVal');
  const startKeySelect = document.getElementById('vocalScaleStartKey');
  const endKeySelect = document.getElementById('vocalScaleEndKey');
  let currentBpm = Number(bpmInput?.value || 95);
  let customStartMidi = 48; // C3
  let customEndMidi = 55;   // G3

  // 填充自定义练声音域下拉框（C2 = 36 到 C5 = 72，共 3 个完整八度可选）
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

  const syncPianoViewToStart = () => {
    // 根据用户选的起音自动对齐钢琴显示八度，确保弹奏时琴键高亮在视野内
    const desiredOct = Math.max(2, Math.min(4, Math.floor(customStartMidi / 12) - 1));
    if (desiredOct !== baseOctave) {
      baseOctave = desiredOct;
      renderKeys();
    }
  };

  const syncMinimalMeta = () => {
    const metaEl = document.getElementById('pianoMinimalMeta');
    if (metaEl) {
      metaEl.textContent = `${currentBpm} BPM · ${midiToLabel(customStartMidi)} → ${midiToLabel(customEndMidi)}`;
    }
  };
  syncMinimalMeta();

  // 断点续播状态：停止后记住当前练声曲、当前调性与当前音符位置，再点播放从停下的地方无缝继续
  let lastExerciseId = 'five_updown';
  let pausedRootMidi = null;
  let pausedPhase = 'chord';
  let pausedStepIdx = 0;

  const resetResumePoint = () => {
    pausedRootMidi = null;
    pausedPhase = 'chord';
    pausedStepIdx = 0;
  };

  startKeySelect?.addEventListener('change', () => {
    customStartMidi = Number(startKeySelect.value) || 48;
    resetResumePoint();
    syncPianoViewToStart();
    syncMinimalMeta();
  });

  endKeySelect?.addEventListener('change', () => {
    customEndMidi = Number(endKeySelect.value) || 55;
    resetResumePoint();
    syncMinimalMeta();
  });

  document.querySelectorAll('.scale-preset-range').forEach((btn) => {
    btn.addEventListener('click', () => {
      customStartMidi = Number(btn.getAttribute('data-start')) || 48;
      customEndMidi = Number(btn.getAttribute('data-end')) || 55;
      if (startKeySelect) startKeySelect.value = String(customStartMidi);
      if (endKeySelect) endKeySelect.value = String(customEndMidi);
      resetResumePoint();
      syncPianoViewToStart();
      syncMinimalMeta();
    });
  });

  const getStepMs = () => Math.round(60000 / Math.max(60, Math.min(180, currentBpm)));

  bpmInput?.addEventListener('input', () => {
    currentBpm = Number(bpmInput.value) || 95;
    if (bpmValEl) bpmValEl.textContent = `${currentBpm} BPM`;
    syncMinimalMeta();
  });

  document.getElementById('pianoMinimalPlayBtn')?.addEventListener('click', () => {
    startExercise(activeExerciseId || lastExerciseId || 'five_updown');
  });
  document.getElementById('pianoMinimalStopBtn')?.addEventListener('click', () => {
    stopScale();
  });

  const playChordHint = (rootMidi) => {
    const chordHold = Math.max(0.45, (getStepMs() / 1000) * 1.1);
    [0, 4, 7].forEach((iv) => playPianoNote(rootMidi + iv, chordHold));
  };

  const stopScale = (keepResume = true) => {
    scaleRunning = false;
    activeExerciseId = null;
    clearTimeout(scaleTimer);
    if (!keepResume) resetResumePoint();
    if (scaleBtn) {
      scaleBtn.textContent = isZh() ? '▶ 播放示范' : '▶ Play Demo';
      scaleBtn.classList.remove('pulse-ring');
    }
    if (nowPlayingEl) {
      if (keepResume && pausedRootMidi !== null) {
        const keyName = midiToLabel(pausedRootMidi);
        nowPlayingEl.textContent = isZh() ? `已暂停于 ${keyName}（点击继续）` : `Paused at ${keyName} (resume)`;
      } else {
        nowPlayingEl.textContent = '';
      }
    }
    renderExerciseCards();
  };

  const startExercise = (exId) => {
    const ex = VOCAL_EXERCISES.find((item) => item.id === exId) || VOCAL_EXERCISES[0];
    if (scaleRunning && activeExerciseId === ex.id) {
      stopScale(true);
      return;
    }
    // 切换到另一条不同的练声曲时从头开始；继续同一条练声曲则从断点续播
    const isSameExercise = lastExerciseId === ex.id;
    stopScale(isSameExercise);

    const minBound = Math.min(customStartMidi, customEndMidi);
    const maxBound = Math.max(customStartMidi, customEndMidi);
    const canResume =
      isSameExercise &&
      pausedRootMidi !== null &&
      pausedRootMidi >= minBound &&
      pausedRootMidi <= maxBound;

    let currentRoot = canResume ? pausedRootMidi : customStartMidi;
    let phase = canResume ? pausedPhase : 'chord';
    let stepIdx = canResume ? pausedStepIdx : 0;

    scaleRunning = true;
    activeExerciseId = ex.id;
    lastExerciseId = ex.id;
    syncPianoViewToStart();
    if (scaleBtn) {
      scaleBtn.textContent = isZh() ? '⏹ 停止示范' : '⏹ Stop Demo';
      scaleBtn.classList.add('pulse-ring');
    }
    renderExerciseCards();

    const tick = () => {
      if (!scaleRunning) return;
      // 实时保存当前断点位置，随时停止都能精准续播
      pausedRootMidi = currentRoot;
      pausedPhase = phase;
      pausedStepIdx = stepIdx;

      const stepMs = getStepMs();
      const keyName = midiToLabel(currentRoot);
      const rangeStr = `${midiToLabel(customStartMidi)}→${midiToLabel(customEndMidi)}`;
      if (nowPlayingEl) {
        nowPlayingEl.textContent = isZh()
          ? `正在示范：${ex.titleZh} · 当前 ${keyName}（${rangeStr}）· ${currentBpm} BPM`
          : `Playing: ${ex.titleEn} · Key ${keyName} (${rangeStr}) · ${currentBpm} BPM`;
      }

      if (phase === 'chord') {
        playChordHint(currentRoot);
        phase = 'notes';
        stepIdx = 0;
        pausedPhase = phase;
        pausedStepIdx = stepIdx;
        scaleTimer = setTimeout(tick, Math.round(stepMs * 1.45));
        return;
      }

      if (stepIdx < ex.pattern.length) {
        const offset = ex.pattern[stepIdx];
        const noteHold = ex.staccato ? Math.min(0.22, (stepMs / 1000) * 0.45) : Math.max(0.32, (stepMs / 1000) * 1.15);
        playPianoNote(currentRoot + offset, noteHold);
        stepIdx++;
        pausedStepIdx = stepIdx;
        scaleTimer = setTimeout(tick, stepMs);
      } else {
        // 换气停顿后按用户设定的 起调→终调 方向逐半音移动（支持上行、下行或固定单调）
        if (customStartMidi === customEndMidi) {
          currentRoot = customStartMidi;
        } else if (customEndMidi > customStartMidi) {
          currentRoot = currentRoot >= customEndMidi ? customStartMidi : currentRoot + 1;
        } else {
          currentRoot = currentRoot <= customEndMidi ? customStartMidi : currentRoot - 1;
        }
        phase = 'chord';
        stepIdx = 0;
        pausedRootMidi = currentRoot;
        pausedPhase = phase;
        pausedStepIdx = stepIdx;
        scaleTimer = setTimeout(tick, Math.round(stepMs * 1.25));
      }
    };

    tick();
  };

  function renderExerciseCards() {
    if (!scalesGrid) return;
    const zh = isZh();
    scalesGrid.innerHTML = VOCAL_EXERCISES.map((ex) => {
      const playing = scaleRunning && activeExerciseId === ex.id;
      return `
        <div class="rounded-2xl p-4 ${playing ? 'bg-[#61EFCA]/12 border-[#61EFCA]/45' : 'bg-white/[0.025] hover:bg-white/[0.05] border-white/[0.08]'} border transition flex flex-col justify-between gap-3">
          <div>
            <div class="mb-1.5">
              <span class="font-bold text-sm text-white">${zh ? ex.titleZh : ex.titleEn}</span>
            </div>
            <div class="font-mono text-[11px] font-semibold text-[#61EFCA] bg-[#61EFCA]/10 border border-[#61EFCA]/25 rounded-lg px-2.5 py-1 mb-1.5 inline-block">${ex.notation}</div>
            <p class="text-[11px] text-zinc-400 leading-relaxed">${zh ? ex.tipZh : ex.tipEn}</p>
          </div>
          <div class="flex items-center justify-end">
            <button type="button" data-ex-id="${ex.id}" class="play-vocal-ex-btn px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${playing ? 'bg-rose-500 text-white' : 'bg-white/[0.08] hover:bg-[#61EFCA] text-zinc-100 hover:text-[#06211B]'}">
              ${playing ? (zh ? '⏹ 停止示范' : '⏹ Stop') : (zh ? '▶ 示范播放' : '▶ Play Demo')}
            </button>
          </div>
        </div>`;
    }).join('');

    scalesGrid.querySelectorAll('.play-vocal-ex-btn').forEach((btn) => {
      btn.addEventListener('click', () => startExercise(btn.getAttribute('data-ex-id')));
    });
  }

  scaleBtn?.addEventListener('click', () => {
    if (scaleRunning) stopScale(true);
    else startExercise(lastExerciseId || 'five_updown');
  });

  renderKeys();
  syncSustainBtn();
  renderExerciseCards();

  return {
    stopAll: stopScale,
    syncLang() {
      syncSustainBtn();
      renderExerciseCards();
      if (scaleBtn && !scaleRunning) {
        scaleBtn.textContent = isZh() ? '▶ 播放示范' : '▶ Play Demo';
      }
    },
  };
}
