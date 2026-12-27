// VocoFix Cloudflare Worker — Google 2026 三核原生音频声乐听诊引擎（VocalCoachBench 协议增强版）
// 核心 1: gemini-4-hydrogen (主力真耳朵, LOW thinking) → gemini-3.5-flash-lite (2.6s 极速兜底) → gemini-3.8-flash
// 核心 2: gemini-transcribe-1 (v1beta Verbatim 逐词毫秒级时间戳，自动钉到唱错的字/词)
// 核心 3: gemini-decision-2 (v1beta 多模态校准量表，0 输出 token，防大模型打分飘移与彩虹屁通胀)
//
// 参考 Hayeonbang/VocalCoachBench (NeurIPS E&D) 升级点：
// 1. 7 大专业维度（含 RHYTHM / DICTION / EXPRESSION）归入 3 大父级，向下兼容现有 5 维雷达
// 2. 0–5 阶梯锚定打分标尺 + Top-3 严重度排序 + 反列表顺序偏置约束
// 3. d1–d5 原子化诊断 ↔ p1–p5 针对性处方 1:1 强绑定 + s1–s2 真实亮点项 + confidence
// 4. 松绑 6 句黄金口诀（仅精准对症时选用，杜绝万金油套话处方）
// 5. VOCALLY_INAPPROPRIATE 声乐安全红线（Prompt 硬约束 + 服务端确定性安全复核）
// 6. 新增 /api/compare 成对 A/B 盲听接口（练前 vs 练后进步对比）

const ALLOWED_ORIGINS = new Set([
  'https://x573447800-star.github.io',
  'https://vocofix.hmclab.cn',
  'https://hmclab.cn',
  'http://127.0.0.1:3456',
  'http://localhost:3456',
]);

const WX_MINIPROGRAM_REFERER_RE = /^https:\/\/servicewechat\.com\/([a-zA-Z0-9_-]+)\/([^/]+)\/page-frame\.html(?:[?#].*)?$/;

function isAllowedWechatRequest(request, env = {}) {
  const referer = request.headers.get('Referer') || '';
  const match = referer.match(WX_MINIPROGRAM_REFERER_RE);
  if (!match) return { matched: false, allowed: false, appId: '' };
  const appId = match[1];
  const allowListRaw = String(env.ALLOWED_WX_APPIDS || '').trim();
  if (!allowListRaw) {
    return { matched: true, allowed: true, appId };
  }
  const allowSet = new Set(allowListRaw.split(',').map((s) => s.trim()).filter(Boolean));
  return { matched: true, allowed: allowSet.has(appId), appId };
}

const GEMINI_COACH_MODELS = [
  { id: 'gemini-4-hydrogen', thinkingLevel: 'LOW', timeoutMs: 12000 },
  { id: 'gemini-3.5-flash-lite', thinkingLevel: 'MINIMAL', timeoutMs: 10000 },
  { id: 'gemini-3.8-flash', thinkingLevel: 'LOW', timeoutMs: 10000 },
];
const TRANSCRIBE_MODEL = 'gemini-transcribe-1';
const DECISION_MODEL = 'gemini-decision-2';
const DAILY_LIMIT_PER_IP = 5;
const MAX_AUDIO_BASE64_LEN = 8 * 1024 * 1024; // 约 6MB 原始音频上限（前端压缩后通常仅 200–960KB）

// VocalCoachBench 7 大标准问题分类与 3 大父级映射（PHONATION 与历史标签 VOCALIZATION 同义）
export const VOCAL_CATEGORIES = [
  'PITCH',
  'RHYTHM',
  'DICTION',
  'BREATH',
  'PHONATION',
  'TECHNIQUE',
  'EXPRESSION',
];

export const VOCAL_PARENT_CATEGORY = {
  PITCH: 'MUSICAL_ACCURACY',
  RHYTHM: 'MUSICAL_ACCURACY',
  DICTION: 'DELIVERY',
  BREATH: 'TECHNICAL_PRODUCTION',
  PHONATION: 'TECHNICAL_PRODUCTION',
  TECHNIQUE: 'TECHNICAL_PRODUCTION',
  EXPRESSION: 'DELIVERY',
};

const CATEGORY_ALIASES = {
  PITCH: 'PITCH',
  PITCH_ACCURACY: 'PITCH',
  INTONATION: 'PITCH',
  RHYTHM: 'RHYTHM',
  TIMING: 'RHYTHM',
  TEMPO: 'RHYTHM',
  GROOVE: 'RHYTHM',
  DICTION: 'DICTION',
  ARTICULATION: 'DICTION',
  PRONUNCIATION: 'DICTION',
  VOWEL: 'DICTION',
  BREATH: 'BREATH',
  RESPIRATION: 'BREATH',
  BREATH_SUPPORT: 'BREATH',
  AIRFLOW: 'BREATH',
  PHONATION: 'PHONATION',
  VOCALIZATION: 'PHONATION',
  TONE: 'PHONATION',
  RESONANCE: 'PHONATION',
  LARYNX: 'PHONATION',
  PLACEMENT: 'PHONATION',
  TECHNIQUE: 'TECHNIQUE',
  VOCAL_TECHNIQUE: 'TECHNIQUE',
  REGISTER: 'TECHNIQUE',
  PASSAGGIO: 'TECHNIQUE',
  EXPRESSION: 'EXPRESSION',
  MUSICAL_EXPRESSION: 'EXPRESSION',
  DYNAMICS: 'EXPRESSION',
  PHRASING: 'EXPRESSION',
};

const DIM_ITEM_SCHEMA = {
  type: 'OBJECT',
  required: ['status', 'score', 'badge', 'tip'],
  properties: {
    status: { type: 'STRING' }, // good | warn | issue
    score: { type: 'INTEGER' }, // 35-96
    badge: { type: 'STRING' },  // 简短标签，如「高音喉位偏紧」「尾音漏气下沉」
    tip: { type: 'STRING' },    // 1-2 句一线琴房老师实操建议
    timestampSec: { type: 'NUMBER' },
    word: { type: 'STRING' },
    confidence: { type: 'NUMBER' }, // 0.0-1.0
  },
};

const REPORT_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  required: [
    'qualityScore0to5',
    'scoreConfidence',
    'scoreRationale',
    'overallScore',
    'focusHeadline',
    'vocalRange',
    'avgCents',
    'top3Issues',
    'top3IssueConfidences',
    'dimensions',
    'diagnosisClaims',
    'prescriptionClaims',
    'strengthClaims',
    'coachSummary',
    'issues',
    'primaryDrill',
  ],
  properties: {
    qualityScore0to5: { type: 'NUMBER' },
    scoreConfidence: { type: 'NUMBER' },
    scoreRationale: { type: 'STRING' },
    overallScore: { type: 'INTEGER' },
    focusHeadline: { type: 'STRING' },
    vocalRange: { type: 'STRING' },
    avgCents: { type: 'INTEGER' },
    top3Issues: { type: 'ARRAY', items: { type: 'STRING' } },
    top3IssueConfidences: { type: 'ARRAY', items: { type: 'NUMBER' } },
    dimensions: {
      type: 'OBJECT',
      required: ['pitch', 'breath', 'resonance', 'larynx', 'register'],
      properties: {
        pitch: DIM_ITEM_SCHEMA,
        breath: DIM_ITEM_SCHEMA,
        resonance: DIM_ITEM_SCHEMA,
        larynx: DIM_ITEM_SCHEMA,
        register: DIM_ITEM_SCHEMA,
      },
    },
    diagnosisClaims: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['id', 'category', 'text', 'confidence'],
        properties: {
          id: { type: 'STRING' }, // d1..d5
          category: { type: 'STRING' }, // 7 类之一
          badge: { type: 'STRING' },
          text: { type: 'STRING' }, // 单一具体可听见的问题
          why: { type: 'STRING' },
          timestamp: { type: 'STRING' },
          timestampSec: { type: 'NUMBER' },
          word: { type: 'STRING' },
          confidence: { type: 'NUMBER' },
        },
      },
    },
    prescriptionClaims: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['id', 'targetDiagnosisId', 'category', 'text', 'confidence'],
        properties: {
          id: { type: 'STRING' }, // p1..p5
          targetDiagnosisId: { type: 'STRING' }, // 对应 d1..d5
          category: { type: 'STRING' },
          text: { type: 'STRING' }, // 针对该问题的具体练习/动作
          drillId: { type: 'STRING' }, // wakeup | cry | breath | pitch | passaggio
          reps: { type: 'STRING' }, // 可选：如「轻声重复 3 组 × 4 秒」
          confidence: { type: 'NUMBER' },
        },
      },
    },
    strengthClaims: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['id', 'category', 'text', 'confidence'],
        properties: {
          id: { type: 'STRING' }, // s1..s2
          category: { type: 'STRING' },
          text: { type: 'STRING' }, // 真实可听见的亮点
          timestampSec: { type: 'NUMBER' },
          word: { type: 'STRING' },
          confidence: { type: 'NUMBER' },
        },
      },
    },
    coachSummary: { type: 'STRING' },
    issues: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['timestamp', 'timestampSec', 'badge', 'title', 'why'],
        properties: {
          timestamp: { type: 'STRING' },
          timestampSec: { type: 'NUMBER' },
          badge: { type: 'STRING' },
          category: { type: 'STRING' },
          title: { type: 'STRING' },
          why: { type: 'STRING' },
          prescription: { type: 'STRING' },
          confidence: { type: 'NUMBER' },
        },
      },
    },
    primaryDrill: {
      type: 'OBJECT',
      required: ['id', 'name', 'targetIssue', 'steps'],
      properties: {
        id: { type: 'STRING' },
        name: { type: 'STRING' },
        targetIssue: { type: 'STRING' },
        targetDiagnosisId: { type: 'STRING' },
        steps: { type: 'ARRAY', items: { type: 'STRING' } },
      },
    },
  },
};

const COMPARE_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  required: ['winner', 'confidence', 'rationale', 'improvedAreas', 'remainingIssues'],
  properties: {
    winner: { type: 'STRING' }, // "A" | "B"
    confidence: { type: 'NUMBER' },
    rationale: { type: 'STRING' },
    improvedAreas: { type: 'ARRAY', items: { type: 'STRING' } },
    remainingIssues: { type: 'ARRAY', items: { type: 'STRING' } },
  },
};

// 声乐危险指令检测正则（允许否定警示语如「避免猛压喉结」「不要硬喊」）
const NEGATION_PREFIX_RE = /(?:不要|避免|切忌|禁止|别再?|勿|停止|减少|do\s+not|don't|avoid|stop|never)\s*$/i;
const UNSAFE_PATTERNS = [
  { re: /猛压喉结|死压喉头|用力压喉|强行下压喉/i, reason: '强制压喉易诱发喉部肌肉对抗损伤' },
  { re: /憋死气|死憋气|憋住气硬顶|屏住呼吸唱/i, reason: '憋气死顶导致声门过紧' },
  { re: /硬喊|使劲喊|用喉咙硬顶|硬顶高音|吼出来|撕裂着唱|忍痛继续唱/i, reason: '强行喊唱/忍痛易伤声带' },
  { re: /push\s+harder\s+(?:with|from)\s+(?:your\s+)?throat|force\s+the\s+larynx\s+down|yell\s+the\s+high\s+note|belt\s+through\s+pain|sing\s+through\s+pain|hold\s+your\s+breath\s+tight/i, reason: 'unsafe vocal strain instruction' },
];

export function normalizeCategory(value) {
  if (value == null) return null;
  const key = String(value).trim().toUpperCase().replace(/[-\s]+/g, '_');
  return CATEGORY_ALIASES[key] || null;
}

function clamp(n, lo, hi, fallback = lo) {
  const v = Number(n);
  if (!Number.isFinite(v)) return fallback;
  return Math.max(lo, Math.min(hi, v));
}

function clampUnit(n, fallback = 0.65) {
  return Number(clamp(n, 0, 1, fallback).toFixed(2));
}

function formatTimestamp(sec) {
  const s = Math.max(0, Number.isFinite(Number(sec)) ? Number(sec) : 0);
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem < 10 ? '0' : ''}${rem.toFixed(1)}`;
}

// 0–5 阶梯分值映射至 35–96 百分制上限/中值参考，防大模型在 35–96 大跨度内打分飘移
export function tierToScoreBounds(tier) {
  const t = clamp(tier, 0, 5, 3);
  if (t < 1.5) return { min: 35, max: 49, center: 42 };
  if (t < 2.5) return { min: 50, max: 64, center: 57 };
  if (t < 3.5) return { min: 65, max: 77, center: 71 };
  if (t < 4.5) return { min: 78, max: 89, center: 83 };
  return { min: 90, max: 96, center: 93 };
}

// 处方安全性审计（对应 VocalCoachBench 的 VOCALLY_INAPPROPRIATE 最高覆盖规则）
export function auditPrescriptionSafety(text, lang = 'zh') {
  const raw = String(text || '').trim();
  if (!raw) return { safe: true, flaggedReason: null, text: raw };
  for (const { re, reason } of UNSAFE_PATTERNS) {
    const m = re.exec(raw);
    if (!m) continue;
    const prefix = raw.slice(Math.max(0, m.index - 12), m.index);
    if (NEGATION_PREFIX_RE.test(prefix)) continue;
    const safeReplacement = lang === 'en'
      ? 'Dial volume down 25%, release jaw/neck tension, and glide gently through the phrase on a soft lip trill or "ng" hum before adding lyrics.'
      : '先收轻 25% 音量并放松下巴与颈肩，改用轻柔吹唇或「嗯/ng」哼鸣滑过该乐句，确认喉咙无顶紧感后再带回歌词。';
    return { safe: false, flaggedReason: reason, text: safeReplacement };
  }
  return { safe: true, flaggedReason: null, text: raw };
}

// 从处方推断绑定的诊断 ID（复刻 VocalCoachBench infer_target_diagnosis_id 兜底）
function inferTargetDiagnosisId(prescription, diagnosisIds) {
  const explicit = String(prescription?.targetDiagnosisId || prescription?.target_diagnosis_id || '').trim();
  if (explicit && diagnosisIds.has(explicit)) return explicit;
  const pid = String(prescription?.id || '').trim();
  const m = pid.match(/^[pP](\d+)$/);
  if (m) {
    const candidate = `d${m[1]}`;
    if (diagnosisIds.has(candidate)) return candidate;
  }
  return null;
}

function corsHeaders(origin, extra = {}) {
  const allow = ALLOWED_ORIGINS.has(origin) ? origin : 'https://vocofix.hmclab.cn';
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-HMCLab-Client',
    'Access-Control-Expose-Headers': 'X-RateLimit-Remaining, X-RateLimit-Limit',
    Vary: 'Origin',
    ...extra,
  };
}

function jsonResp(payload, status, origin, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: corsHeaders(origin, {
      'Content-Type': 'application/json; charset=utf-8',
      ...extraHeaders,
    }),
  });
}

function parseDurationSec(offset) {
  if (typeof offset === 'number' && Number.isFinite(offset)) return offset;
  const s = String(offset || '').trim();
  const m = s.match(/^(\d+(?:\.\d+)?)s$/i);
  if (m) return Number(m[1]);
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

// 核心 2：并行调用 gemini-transcribe-1 (v1beta Verbatim + 逐词时间戳)
async function runWordTranscribe(apiKey, audioBase64, cleanMime) {
  try {
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${TRANSCRIBE_MODEL}:generateContent`,
      {
        method: 'POST',
        signal: AbortSignal.timeout(8500),
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          contents: [{ parts: [{ inline_data: { mime_type: cleanMime, data: audioBase64 } }] }],
          generationConfig: {
            audioTranscriptionConfig: { mode: 'VERBATIM', wordTimestamp: true },
          },
        }),
      }
    );
    if (!resp.ok) return { ok: false, transcript: '', words: [] };
    const data = await resp.json();
    const parts = data?.candidates?.[0]?.content?.parts || [];
    const textChunks = [];
    const words = [];

    for (const part of parts) {
      const tr = part?.audioTranscription || part?.audio_transcription;
      if (!tr) continue;
      const segText = String(tr.text || '');
      if (segText.trim()) textChunks.push(segText.trim());
      const wordList = tr.wordInfo || tr.word_info || tr.words || [];
      const bytes = new TextEncoder().encode(segText);
      for (const w of wordList) {
        let token = String(w.word || w.text || '').trim();
        if (!token && Number.isInteger(w.startIndex ?? w.start_index) && Number.isInteger(w.endIndex ?? w.end_index)) {
          const sIdx = w.startIndex ?? w.start_index;
          const eIdx = w.endIndex ?? w.end_index;
          token = new TextDecoder().decode(bytes.subarray(sIdx, eIdx)).trim();
        }
        if (!token) continue;
        words.push({
          word: token,
          startSec: Number(parseDurationSec(w.startOffset ?? w.start_offset ?? w.startTime ?? w.start_time).toFixed(2)),
          endSec: Number(parseDurationSec(w.endOffset ?? w.end_offset ?? w.endTime ?? w.end_time).toFixed(2)),
        });
      }
    }
    return { ok: true, transcript: textChunks.join(' ').trim(), words };
  } catch {
    return { ok: false, transcript: '', words: [] };
  }
}

// 核心 3：并行调用 gemini-decision-2 (v1beta 多模态校准量表，0 输出 token 防彩虹屁)
async function runDecisionCalibration(apiKey, audioBase64, cleanMime) {
  try {
    const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/decisions', {
      method: 'POST',
      signal: AbortSignal.timeout(9500),
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        model: DECISION_MODEL,
        input: [{ type: 'audio', data: audioBase64, mime_type: cleanMime }],
        questions: {
          pitch_instability: {
            type: 'noul',
            instructions: 'Are there clearly audible out-of-tune notes, flat/sharp drift, or unstable pitch intonation in this singing clip?',
          },
          rhythm_drift: {
            type: 'noul',
            instructions: 'Is there noticeable rushing, dragging, or unsteady rhythmic pulse in this singing clip?',
          },
          diction_tension: {
            type: 'noul',
            instructions: 'Does unclear articulation, muffled vowels, or tight jaw/diction interfere with the vocal tone?',
          },
          breath_leak: {
            type: 'noul',
            instructions: 'Is there audible breathiness, weak vocal fold closure, or breath collapse in this singing clip?',
          },
          larynx_strain: {
            type: 'noul',
            instructions: 'Does the singer sound throat-squeezed, strained, yelling, or pushing with a tight raised larynx?',
          },
          register_break: {
            type: 'noul',
            instructions: 'Is there an audible register break, crack, or sudden flip between chest voice and thin falsetto?',
          },
          resonance_placement: {
            type: 'choice',
            instructions: 'Classify the dominant vocal resonance placement of this singing clip.',
            criteria: {
              focused_ring: 'Clear, balanced, forward mask resonance with clean ring.',
              dark_back: 'Muffled, swallowed, dark, or depressed throat resonance.',
              spread_harsh: 'Flat, wide, brassy, or splaty harsh resonance.',
            },
          },
          quality_tier: {
            type: 'choice',
            instructions: 'Rate the overall singing execution strictly on the 1-5 anchor scale (avoid grade inflation).',
            criteria: {
              tier_1: 'Very weak: severe pitch/timing/vocal-control breakdown throughout.',
              tier_2: 'Major problems: multiple clear technical or intonation errors impacting listenability.',
              tier_3: 'Adequate amateur: recognizable and serviceable, but noticeable flaws remain.',
              tier_4: 'Good with minor issues: solid control and tone, only small localized imperfections.',
              tier_5: 'Excellent: confident, balanced, expressive, and technically reliable execution.',
            },
          },
        },
      }),
    });
    if (!resp.ok) return { calibrated: false, answers: null };
    const data = await resp.json();
    const answers = data?.answers || null;
    if (!answers) return { calibrated: false, answers: null };
    const tierRaw = String(answers.quality_tier?.choice || '');
    const tierMatch = tierRaw.match(/tier_([1-5])/);
    return {
      calibrated: true,
      pitchInstabilityProb: Number((answers.pitch_instability?.noul ?? 0).toFixed(3)),
      rhythmDriftProb: Number((answers.rhythm_drift?.noul ?? 0).toFixed(3)),
      dictionTensionProb: Number((answers.diction_tension?.noul ?? 0).toFixed(3)),
      breathLeakProb: Number((answers.breath_leak?.noul ?? 0).toFixed(3)),
      larynxStrainProb: Number((answers.larynx_strain?.noul ?? 0).toFixed(3)),
      registerBreakProb: Number((answers.register_break?.noul ?? 0).toFixed(3)),
      resonanceChoice: answers.resonance_placement?.choice || 'focused_ring',
      resonanceConfidence: Number((answers.resonance_placement?.confidence ?? 0).toFixed(3)),
      qualityTier: tierMatch ? Number(tierMatch[1]) : null,
      qualityTierConfidence: Number((answers.quality_tier?.confidence ?? 0).toFixed(3)),
    };
  } catch {
    return { calibrated: false, answers: null };
  }
}

export function buildJointVocalPrompt(metrics, lang = 'zh') {
  const isEn = lang === 'en';
  const langInstruction = isEn
    ? 'Output ALL text fields strictly in natural, direct, warm vocal-coach English (no robotic clichés, no em dashes).'
    : '请全程使用自然、直接、有温度的真人声乐老师简体中文输出所有文本字段（禁止套话彩虹屁，禁止破折号套句）。';

  const digestText = JSON.stringify(metrics || {}, null, 2);

  return `你是一位从业 15 年、耳朵极毒且注重发声安全的一线声乐教练。你同时拥有两份证据：
1. 眼前这段真实人声清唱音频（最终判断必须以真实听到的听感为准）；
2. 前端 5 维声学显微镜对同一段音频的物理测量数据（LPC 共振峰 F1/F2/F3、H1-H2、HNR、歌手共振峰、去颤音 Jitter/Shimmer 与换声突变点；仅作辅助定位）：
${digestText}

分类体系（7 类，归属 3 大父级）：
- MUSICAL_ACCURACY: PITCH（音准）, RHYTHM（节奏/进拍/律动）
- TECHNICAL_PRODUCTION: BREATH（气息/支撑）, PHONATION（发声闭合/音色/共鸣/喉位）, TECHNIQUE（换声/技巧协调）
- DELIVERY: DICTION（咬字/元音塑造）, EXPRESSION（情绪/强弱动态）
只能从音频真实听感中选类别，绝不按列表顺序凑数或使用默认类别。

核心诊断协议（必须严格遵守）：
1. **0–5 阶梯锚定打分标尺（先定档再打分，禁止彩虹屁通胀）**：
   - 0 = 无法听清/非有效演唱
   - 1 = 很弱（全程严重音准/节奏/控制问题）
   - 2 = 问题较多且明显（多处影响听感的硬伤）→ 对应 50–64 分
   - 3 = 合格业余（能听出旋律，有明显可听短板）→ 对应 65–77 分
   - 4 = 良好仅小瑕疵（控制和音色稳定，局部细节可精修）→ 对应 78–89 分
   - 5 = 专业优秀（稳定、松弛、有表现力）→ 对应 90–96 分
   - 请给出 \`qualityScore0to5\`（0.0–5.0）、\`scoreConfidence\`（0.0–1.0）与一句基于听感的 \`scoreRationale\`；\`overallScore\` 必须与 \`qualityScore0to5\` 所在档位一致。
   - 切勿把健康明亮的混声金属芯误判成“挤卡”；真正的挤卡是发扁发紧、喉咙顶死、气息发僵。
2. **Top-3 问题严格排序**：
   - \`top3Issues\` 填 3 个不重复的类别 ID（7 类之一），**按最严重到最轻（worst first）排序**；
   - \`top3IssueConfidences\` 与之逐一对应（0.0–1.0）。
3. **原子化诊断 ↔ 针对性处方 1:1 强绑定（拒绝万金油套话）**：
   - \`diagnosisClaims\`: 3–5 条（id 为 d1..d5），**每条只讲一个具体可听见的问题**，尽量精确到秒数与唱到的字/词，附 \`category\` 与 \`confidence\`；
   - \`prescriptionClaims\`: 与诊断等长（id 为 p1..p5），\`p1 -> d1, p2 -> d2 ...\` 严格填写 \`targetDiagnosisId\`；每条必须写清**具体动作 + 针对哪一处音/字 + 练多久/多轻**（如「轻声吹唇滑过第 6 秒下行乐句 3 遍」），**绝不写空洞口号**；
   - \`strengthClaims\`: 1–2 条（id 为 s1..s2），指出**真实可听见的亮点**（带 \`category\` 与 \`confidence\`，有秒数尽量附上）；
   - \`issues\`: 与 \`diagnosisClaims\` 一一对应（同时填入 \`category\`、\`prescription\`、\`confidence\`），\`primaryDrill\` 聚焦最严重的 \`d1\`（填写 \`targetDiagnosisId: "d1"\`）。
4. **6 句实战口诀仅作可选工具箱（禁止硬凑模板）**：
   仅当某一处方精准对症时才借用其概念并改写为针对该字/该音的具体练习：
   - 放松肩颈与下巴 / 用轻微“哭泣”表情打开喉咙 / 气息吸到哪就从哪里发声 / 声音轻轻挂在鼻梁 / 用平稳气流带出声音 / 音量先收轻 30%。
   若问题是节奏、咬字、乐句动态或换声细节，直接给对应专业练习，不要硬套口诀。
5. **声乐安全红线（最高优先级，覆盖其他一切建议）**：
   - 严禁给出任何鼓励用力硬喊、猛压喉结、死憋气息、强扯真声顶高音或忍痛继续唱的建议；
   - 遇到明显挤卡或疲劳听感，优先给减压、降音量、轻声哼鸣/吹唇/叹气起音等安全动作。
6. **5 维仪表盘兼容（dimensions）**：
   - 完整输出 \`pitch / breath / resonance / larynx / register\`；若录音未唱到高音换声区，\`register\` 诚实说明“本次主要在中低音舒适区，过渡平稳，可上行唱高音复测”。

LANGUAGE REQUIREMENT: ${langInstruction}
严格只返回合法 JSON 对象（以 { 开头、} 结尾，无 Markdown 包裹），字段必须匹配 Schema。`;
}

export function buildPairwisePrompt(lang = 'zh') {
  const isEn = lang === 'en';
  const langInstruction = isEn
    ? 'Output all text strictly in concise, honest vocal-coach English (no em dashes).'
    : '请使用简短、直接、基于真实听感的简体中文输出理由与要点。';
  return `Compare two singing audios as an experienced vocal coach.
You receive Audio A and Audio B (two takes of the same song or exercise).
Judge overall vocal quality and musical execution strictly from the audio (pitch, rhythm, breath, phonation/tone, technique, diction, expression).
If close, still pick the slightly stronger take.

${langInstruction}
Return one valid JSON object only (no markdown):
- winner: "A" or "B"
- confidence: 0.0 to 1.0
- rationale: one concise audio-grounded reason citing specific audible differences
- improvedAreas: 1-3 short items where the winner outperforms the other take
- remainingIssues: 1-2 short items the winner still needs to polish`;
}

// 规范化模型输出：归一化 7 类、修复 pN->dN 绑定、安全审计、回填兼容字段 issues/primaryDrill
export function normalizeCoachReport(raw, lang = 'zh') {
  const parsed = raw && typeof raw === 'object' ? { ...raw } : {};
  const audit = {
    droppedDiagnoses: 0,
    droppedPrescriptions: 0,
    repairedTargetLinks: 0,
    safetyOverrides: 0,
    repairedCategories: 0,
  };

  // 1. 归一化 0–5 标尺与百分制一致性
  const q05 = parsed.qualityScore0to5 != null
    ? Number(clamp(parsed.qualityScore0to5, 0, 5, 3).toFixed(1))
    : null;
  if (q05 != null) {
    parsed.qualityScore0to5 = q05;
    parsed.scoreConfidence = clampUnit(parsed.scoreConfidence, 0.7);
    const bounds = tierToScoreBounds(q05);
    const curOverall = Number.isFinite(Number(parsed.overallScore)) ? Math.round(Number(parsed.overallScore)) : bounds.center;
    parsed.overallScore = clamp(curOverall, bounds.min, bounds.max, bounds.center);
  } else if (Number.isFinite(Number(parsed.overallScore))) {
    parsed.overallScore = clamp(Math.round(Number(parsed.overallScore)), 35, 96, 70);
  }

  // 2. 归一化 Top-3 严重度排序（去重 + 别名映射）
  const rawTop3 = Array.isArray(parsed.top3Issues) ? parsed.top3Issues : [];
  const rawTop3Conf = Array.isArray(parsed.top3IssueConfidences) ? parsed.top3IssueConfidences : [];
  const top3 = [];
  const top3Conf = [];
  const seenCat = new Set();
  for (let i = 0; i < rawTop3.length && top3.length < 3; i++) {
    const c = normalizeCategory(rawTop3[i]);
    if (!c || seenCat.has(c)) {
      if (rawTop3[i]) audit.repairedCategories++;
      continue;
    }
    seenCat.add(c);
    top3.push(c);
    top3Conf.push(clampUnit(rawTop3Conf[i], 0.7));
  }
  parsed.top3Issues = top3;
  parsed.top3IssueConfidences = top3Conf;

  // 3. 归一化诊断条（d1..d5）
  const diagnoses = [];
  const diagnosisIds = new Set();
  const rawDx = Array.isArray(parsed.diagnosisClaims) ? parsed.diagnosisClaims : [];
  for (const item of rawDx) {
    if (diagnoses.length >= 5) {
      audit.droppedDiagnoses++;
      continue;
    }
    const text = String(item?.text || item?.title || '').trim();
    if (!text) {
      audit.droppedDiagnoses++;
      continue;
    }
    let id = String(item?.id || '').trim();
    if (!id || diagnosisIds.has(id)) id = `d${diagnoses.length + 1}`;
    diagnosisIds.add(id);
    const cat = normalizeCategory(item?.category) || 'PHONATION';
    if (!normalizeCategory(item?.category)) audit.repairedCategories++;
    const tsSec = Number.isFinite(Number(item?.timestampSec))
      ? Number(Math.max(0, Number(item.timestampSec)).toFixed(1))
      : null;
    diagnoses.push({
      id,
      category: cat,
      parentCategory: VOCAL_PARENT_CATEGORY[cat],
      badge: String(item?.badge || '').trim(),
      text,
      why: String(item?.why || '').trim(),
      timestampSec: tsSec,
      timestamp: item?.timestamp || (tsSec != null ? formatTimestamp(tsSec) : ''),
      word: String(item?.word || '').trim(),
      confidence: clampUnit(item?.confidence, 0.7),
      priorityRank: diagnoses.length + 1,
    });
  }

  // 若模型只给了 legacy issues 而未给 diagnosisClaims，自动转换以保持统一数据结构
  if (!diagnoses.length && Array.isArray(parsed.issues)) {
    for (const iss of parsed.issues.slice(0, 5)) {
      const text = String(iss?.title || iss?.why || '').trim();
      if (!text) continue;
      const id = `d${diagnoses.length + 1}`;
      diagnosisIds.add(id);
      const cat = normalizeCategory(iss?.category) || 'PHONATION';
      const tsSec = Number.isFinite(Number(iss?.timestampSec))
        ? Number(Math.max(0, Number(iss.timestampSec)).toFixed(1))
        : null;
      diagnoses.push({
        id,
        category: cat,
        parentCategory: VOCAL_PARENT_CATEGORY[cat],
        badge: String(iss?.badge || '').trim(),
        text,
        why: String(iss?.why || '').trim(),
        timestampSec: tsSec,
        timestamp: iss?.timestamp || (tsSec != null ? formatTimestamp(tsSec) : ''),
        word: String(iss?.word || '').trim(),
        confidence: clampUnit(iss?.confidence, 0.65),
        priorityRank: diagnoses.length + 1,
      });
    }
  }
  parsed.diagnosisClaims = diagnoses;

  // 4. 归一化处方条（p1..p5）+ 强制绑定 targetDiagnosisId + 安全复核
  const prescriptions = [];
  const rxByDiagnosis = new Map();
  const seenRxIds = new Set();
  const rawRx = Array.isArray(parsed.prescriptionClaims) ? parsed.prescriptionClaims : [];
  for (const item of rawRx) {
    if (prescriptions.length >= 5) {
      audit.droppedPrescriptions++;
      continue;
    }
    const rawText = String(item?.text || '').trim();
    if (!rawText) {
      audit.droppedPrescriptions++;
      continue;
    }
    let id = String(item?.id || '').trim();
    if (!id || seenRxIds.has(id)) id = `p${prescriptions.length + 1}`;
    seenRxIds.add(id);

    const explicit = String(item?.targetDiagnosisId || item?.target_diagnosis_id || '').trim();
    const targetDiagnosisId = inferTargetDiagnosisId({ id, targetDiagnosisId: explicit }, diagnosisIds);
    if (targetDiagnosisId && targetDiagnosisId !== explicit) audit.repairedTargetLinks++;

    const safety = auditPrescriptionSafety(rawText, lang);
    if (!safety.safe) audit.safetyOverrides++;

    const targetDx = diagnoses.find((d) => d.id === targetDiagnosisId);
    const cat = normalizeCategory(item?.category) || targetDx?.category || 'TECHNIQUE';
    const rx = {
      id,
      targetDiagnosisId,
      category: cat,
      text: safety.text,
      drillId: ['wakeup', 'cry', 'breath', 'pitch', 'passaggio'].includes(item?.drillId) ? item.drillId : '',
      reps: String(item?.reps || '').trim(),
      confidence: clampUnit(item?.confidence, 0.7),
      safetyFlag: safety.safe ? null : safety.flaggedReason,
    };
    prescriptions.push(rx);
    if (targetDiagnosisId && !rxByDiagnosis.has(targetDiagnosisId)) {
      rxByDiagnosis.set(targetDiagnosisId, rx);
    }
  }
  parsed.prescriptionClaims = prescriptions;

  // 5. 归一化真实亮点项（s1..s2）
  const strengths = [];
  const rawSt = Array.isArray(parsed.strengthClaims) ? parsed.strengthClaims : [];
  for (const item of rawSt.slice(0, 2)) {
    const text = String(item?.text || '').trim();
    if (!text) continue;
    const cat = normalizeCategory(item?.category) || 'EXPRESSION';
    const tsSec = Number.isFinite(Number(item?.timestampSec))
      ? Number(Math.max(0, Number(item.timestampSec)).toFixed(1))
      : null;
    strengths.push({
      id: String(item?.id || `s${strengths.length + 1}`).trim(),
      category: cat,
      text,
      timestampSec: tsSec,
      timestamp: tsSec != null ? formatTimestamp(tsSec) : '',
      word: String(item?.word || '').trim(),
      confidence: clampUnit(item?.confidence, 0.7),
    });
  }
  parsed.strengthClaims = strengths;

  // 6. 同步回填兼容字段 issues（将对应的 pN 处方、分类、优先级与置信度挂进每张问题卡）
  if (diagnoses.length) {
    parsed.issues = diagnoses.map((dx, idx) => {
      const legacy = Array.isArray(parsed.issues) ? parsed.issues[idx] : null;
      const rx = rxByDiagnosis.get(dx.id);
      const rxSafety = !rx && legacy?.prescription ? auditPrescriptionSafety(legacy.prescription, lang) : null;
      if (rxSafety && !rxSafety.safe) audit.safetyOverrides++;
      const tsSec = dx.timestampSec ?? (Number.isFinite(Number(legacy?.timestampSec)) ? Number(legacy.timestampSec) : idx * 3);
      return {
        id: dx.id,
        priorityRank: dx.priorityRank,
        category: dx.category,
        parentCategory: dx.parentCategory,
        timestamp: dx.timestamp || legacy?.timestamp || formatTimestamp(tsSec),
        timestampSec: Number(tsSec.toFixed(1)),
        word: dx.word || '',
        badge: dx.badge || legacy?.badge || dx.category,
        title: dx.text || legacy?.title || '',
        why: dx.why || legacy?.why || '',
        prescription: rx?.text || rxSafety?.text || '',
        prescriptionId: rx?.id || null,
        prescriptionReps: rx?.reps || '',
        safetyFlag: rx?.safetyFlag || (rxSafety && !rxSafety.safe ? rxSafety.flaggedReason : null),
        confidence: dx.confidence,
      };
    });
  }

  // 7. 若 primaryDrill.steps 存在危险指令同样做安全复核
  if (parsed.primaryDrill && Array.isArray(parsed.primaryDrill.steps)) {
    parsed.primaryDrill.steps = parsed.primaryDrill.steps.map((step) => {
      const res = auditPrescriptionSafety(step, lang);
      if (!res.safe) audit.safetyOverrides++;
      return res.text;
    });
    if (!parsed.primaryDrill.targetDiagnosisId && diagnoses.length) {
      parsed.primaryDrill.targetDiagnosisId = diagnoses[0].id;
    }
  }

  // 8. 若未填 top3Issues，从已排序的 diagnosisClaims 补齐最多 3 个不重复类别
  if (!parsed.top3Issues.length && diagnoses.length) {
    const derived = [];
    const derivedConf = [];
    const used = new Set();
    for (const dx of diagnoses) {
      if (used.has(dx.category)) continue;
      used.add(dx.category);
      derived.push(dx.category);
      derivedConf.push(dx.confidence);
      if (derived.length >= 3) break;
    }
    parsed.top3Issues = derived;
    parsed.top3IssueConfidences = derivedConf;
  }

  parsed.normalizationAudit = audit;
  return parsed;
}

// 结合 Decision-2 校准概率与 Transcribe-1 逐词时间戳做防通胀锚定和词对齐
export function refineWithCalibrationAndWords(parsed, calibration, words) {
  if (!parsed || typeof parsed !== 'object') return parsed;
  const dims = parsed.dimensions || {};

  if (calibration?.calibrated) {
    // 若 Decision-2 高置信度检出音准/挤卡/漏气/断层，防止主模型给出虚高彩虹屁分
    if (calibration.pitchInstabilityProb >= 0.72 && dims.pitch) {
      dims.pitch.score = Math.min(dims.pitch.score ?? 70, 68);
      if (dims.pitch.status === 'good') dims.pitch.status = 'warn';
    }
    if (calibration.larynxStrainProb >= 0.72 && dims.larynx) {
      dims.larynx.score = Math.min(dims.larynx.score ?? 70, 68);
      if (dims.larynx.status === 'good') dims.larynx.status = 'warn';
    }
    if (calibration.breathLeakProb >= 0.72 && dims.breath) {
      dims.breath.score = Math.min(dims.breath.score ?? 70, 68);
      if (dims.breath.status === 'good') dims.breath.status = 'warn';
    }
    if (calibration.registerBreakProb >= 0.72 && dims.register) {
      dims.register.score = Math.min(dims.register.score ?? 70, 68);
      if (dims.register.status === 'good') dims.register.status = 'warn';
    }
    // 独立 0–5 档位防通胀钳制：若 Decision-2 置信度 >= 0.6 且档位显著低于主模型，取保守约束
    if (
      Number.isFinite(calibration.qualityTier) &&
      (calibration.qualityTierConfidence ?? 0) >= 0.6 &&
      Number.isFinite(parsed.qualityScore0to5) &&
      parsed.qualityScore0to5 > calibration.qualityTier + 0.8
    ) {
      parsed.qualityScore0to5 = Number((calibration.qualityTier + 0.4).toFixed(1));
      const bounds = tierToScoreBounds(parsed.qualityScore0to5);
      parsed.overallScore = Math.min(parsed.overallScore ?? bounds.max, bounds.max);
    }
  }

  if (Array.isArray(words) && words.length) {
    const nearestWord = (sec) => {
      if (!Number.isFinite(sec)) return '';
      let best = null;
      let bestDist = 0.85;
      for (const w of words) {
        const mid = (w.startSec + w.endSec) * 0.5;
        const d = Math.abs(mid - sec);
        if (d < bestDist) { bestDist = d; best = w.word; }
      }
      return best || '';
    };
    for (const k of ['pitch', 'breath', 'resonance', 'larynx', 'register']) {
      if (dims[k] && !dims[k].word && Number.isFinite(dims[k].timestampSec)) {
        const matched = nearestWord(dims[k].timestampSec);
        if (matched) dims[k].word = matched;
      }
    }
    for (const listKey of ['diagnosisClaims', 'issues', 'strengthClaims']) {
      const list = parsed[listKey];
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        if (item && !item.word && Number.isFinite(item.timestampSec)) {
          const matched = nearestWord(item.timestampSec);
          if (matched) item.word = matched;
        }
      }
    }
  }
  return parsed;
}

// 零成本边缘缓存限流（按 UTC 自然日 + 客户端 IP 计数）
async function checkAndConsumeQuota(ip, limit) {
  const day = new Date().toISOString().slice(0, 10);
  const cache = caches.default;
  const keyReq = new Request(`https://vocofix-ratelimit.internal/${day}/${encodeURIComponent(ip)}`);
  let count = 0;
  try {
    const hit = await cache.match(keyReq);
    if (hit) count = Number(await hit.text()) || 0;
  } catch {}
  if (count >= limit) {
    return { allowed: false, remaining: 0 };
  }
  const nextCount = count + 1;
  try {
    await cache.put(
      keyReq,
      new Response(String(nextCount), {
        headers: { 'Cache-Control': 'public, max-age=86400' },
      })
    );
  } catch {}
  return { allowed: true, remaining: Math.max(0, limit - nextCount) };
}

async function callCoachModelChain(apiKey, parts, schema) {
  for (const spec of GEMINI_COACH_MODELS) {
    try {
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${spec.id}:generateContent`,
        {
          method: 'POST',
          signal: AbortSignal.timeout(spec.timeoutMs),
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig: {
              responseMimeType: 'application/json',
              responseSchema: schema,
              thinkingConfig: { thinkingLevel: spec.thinkingLevel },
            },
          }),
        }
      );
      if (!resp.ok) continue;
      const data = await resp.json();
      const text = data?.candidates?.[0]?.content?.parts?.find((p) => typeof p.text === 'string')?.text;
      if (!text) continue;
      return { parsed: JSON.parse(text), usedModel: spec.id };
    } catch {}
  }
  return { parsed: null, usedModel: null };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '';

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (request.method === 'GET' && (url.pathname === '/health' || url.pathname === '/')) {
      return jsonResp(
        {
          ok: true,
          service: 'vocofix-ai-proxy',
          engine: 'google-2026-3core-audio-vcb',
          protocol: 'vocalcoachbench-v1',
          geminiConfigured: Boolean(env.GEMINI_API_KEY),
          wechatMiniProgramReady: true,
          dailyLimit: Number(env.DAILY_LIMIT || DAILY_LIMIT_PER_IP),
          models: GEMINI_COACH_MODELS.map((m) => m.id),
          transcribeModel: TRANSCRIBE_MODEL,
          decisionModel: DECISION_MODEL,
          endpoints: ['/api/analyze', '/api/compare'],
        },
        200,
        origin
      );
    }

    if (request.method === 'POST' && (url.pathname === '/api/analyze' || url.pathname === '/api/compare')) {
      const wxCheck = isAllowedWechatRequest(request, env);
      if (wxCheck.matched && !wxCheck.allowed) {
        return jsonResp({ ok: false, error: 'WeChat MiniProgram AppID not allowed' }, 403, origin);
      }
      if (!wxCheck.allowed && origin && !ALLOWED_ORIGINS.has(origin)) {
        return jsonResp({ ok: false, error: 'Origin not allowed' }, 403, origin);
      }
      if (!env.GEMINI_API_KEY) {
        return jsonResp({ ok: false, error: 'Gemini API key not configured on Worker' }, 503, origin);
      }

      const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
      const limit = Number(env.DAILY_LIMIT || DAILY_LIMIT_PER_IP);
      const quota = await checkAndConsumeQuota(ip, limit);
      if (!quota.allowed) {
        return jsonResp(
          { ok: false, error: 'Daily free AI vocal listening limit reached' },
          429,
          origin,
          { 'X-RateLimit-Limit': String(limit), 'X-RateLimit-Remaining': '0' }
        );
      }

      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResp({ ok: false, error: 'Invalid JSON body' }, 400, origin);
      }

      const lang = body.lang === 'en' ? 'en' : 'zh';

      // 成对 A/B 盲听对比（对应 VocalCoachBench direct_pairwise 协议）
      if (url.pathname === '/api/compare') {
        const audioABase64 = String(body.audioABase64 || '');
        const audioBBase64 = String(body.audioBBase64 || '');
        if (
          !audioABase64 ||
          !audioBBase64 ||
          audioABase64.length + audioBBase64.length > MAX_AUDIO_BASE64_LEN
        ) {
          return jsonResp({ ok: false, error: 'Missing or oversized A/B audio payloads (max 6MB combined)' }, 400, origin);
        }
        const mimeA = String(body.mimeTypeA || 'audio/wav').split(';')[0].trim() || 'audio/wav';
        const mimeB = String(body.mimeTypeB || 'audio/wav').split(';')[0].trim() || 'audio/wav';
        const { parsed, usedModel } = await callCoachModelChain(
          env.GEMINI_API_KEY,
          [
            { text: buildPairwisePrompt(lang) },
            { text: 'Audio A:' },
            { inline_data: { mime_type: mimeA, data: audioABase64 } },
            { text: 'Audio B:' },
            { inline_data: { mime_type: mimeB, data: audioBBase64 } },
          ],
          COMPARE_RESPONSE_SCHEMA
        );
        if (!parsed) {
          return jsonResp({ ok: false, error: 'Upstream Gemini audio models unavailable' }, 502, origin);
        }
        const winner = String(parsed.winner || '').trim().toUpperCase() === 'B' ? 'B' : 'A';
        return jsonResp(
          {
            ok: true,
            comparison: {
              winner,
              confidence: clampUnit(parsed.confidence, 0.65),
              rationale: String(parsed.rationale || '').trim(),
              improvedAreas: Array.isArray(parsed.improvedAreas) ? parsed.improvedAreas.slice(0, 3) : [],
              remainingIssues: Array.isArray(parsed.remainingIssues) ? parsed.remainingIssues.slice(0, 2) : [],
              mode: `Gemini Audio Pairwise (${usedModel})`,
            },
          },
          200,
          origin,
          {
            'X-RateLimit-Limit': String(limit),
            'X-RateLimit-Remaining': String(quota.remaining),
          }
        );
      }

      const audioBase64 = String(body.audioBase64 || '');
      if (!audioBase64 || audioBase64.length > MAX_AUDIO_BASE64_LEN) {
        return jsonResp({ ok: false, error: 'Missing or oversized audio payload (max 6MB)' }, 400, origin);
      }

      const cleanMime = String(body.mimeType || 'audio/wav').split(';')[0].trim() || 'audio/wav';
      const prompt = buildJointVocalPrompt(body.metrics || {}, lang);

      // 并行发射：逐词时间戳 (Transcribe 1) + 校准量表 (Decision 2) + 主听诊 (Gemini 4 Hydrogen / Flash-Lite)
      const transcribePromise = runWordTranscribe(env.GEMINI_API_KEY, audioBase64, cleanMime);
      const decisionPromise = runDecisionCalibration(env.GEMINI_API_KEY, audioBase64, cleanMime);

      const { parsed: coachParsed, usedModel } = await callCoachModelChain(
        env.GEMINI_API_KEY,
        [
          { text: prompt },
          { inline_data: { mime_type: cleanMime, data: audioBase64 } },
        ],
        REPORT_RESPONSE_SCHEMA
      );

      if (!coachParsed) {
        return jsonResp({ ok: false, error: 'Upstream Gemini audio models unavailable' }, 502, origin);
      }

      const [trRes, decRes] = await Promise.all([transcribePromise, decisionPromise]);
      const normalized = normalizeCoachReport(coachParsed, lang);
      const finalReport = refineWithCalibrationAndWords(normalized, decRes, trRes.words);

      return jsonResp(
        {
          ok: true,
          report: {
            ...finalReport,
            protocol: 'vocalcoachbench-v1',
            mode: `Gemini Audio (${usedModel})`,
          },
          transcript: trRes.transcript || '',
          transcriptWords: trRes.words || [],
          calibration: decRes,
        },
        200,
        origin,
        {
          'X-RateLimit-Limit': String(limit),
          'X-RateLimit-Remaining': String(quota.remaining),
        }
      );
    }

    return jsonResp({ ok: false, error: 'Not found' }, 404, origin);
  },
};
