// VocoFix v142 Cloudflare Worker — Google 2026 三核原生音频声乐听诊引擎
// 核心 1: gemini-4-hydrogen (主力真耳朵, LOW thinking) → gemini-3.5-flash-lite (2.6s 极速兜底) → gemini-3.8-flash
// 核心 2: gemini-transcribe-1 (v1beta Verbatim 逐词毫秒级时间戳，自动钉到唱错的字/词)
// 核心 3: gemini-decision-2 (v1beta 多模态校准量表，0 输出 token，防大模型打分飘移与彩虹屁通胀)

const ALLOWED_ORIGINS = new Set([
  'https://x573447800-star.github.io',
  'http://127.0.0.1:3456',
  'http://localhost:3456',
]);

const GEMINI_COACH_MODELS = [
  { id: 'gemini-4-hydrogen', thinkingLevel: 'LOW', timeoutMs: 11000 },
  { id: 'gemini-3.5-flash-lite', thinkingLevel: 'MINIMAL', timeoutMs: 10000 },
  { id: 'gemini-3.8-flash', thinkingLevel: 'LOW', timeoutMs: 10000 },
];
const TRANSCRIBE_MODEL = 'gemini-transcribe-1';
const DECISION_MODEL = 'gemini-decision-2';
const DAILY_LIMIT_PER_IP = 5;
const MAX_AUDIO_BASE64_LEN = 8 * 1024 * 1024; // 约 6MB 原始音频上限（前端压缩后通常仅 200–960KB）

const DIM_ITEM_SCHEMA = {
  type: 'OBJECT',
  required: ['status', 'score', 'badge', 'tip'],
  properties: {
    status: { type: 'STRING' }, // good | warn | issue
    score: { type: 'INTEGER' }, // 30-98
    badge: { type: 'STRING' },  // 简短标签，如「高音喉位偏紧」「尾音漏气下沉」
    tip: { type: 'STRING' },    // 1-2 句一线琴房老师实操建议
    timestampSec: { type: 'NUMBER' },
    word: { type: 'STRING' },
  },
};

const REPORT_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  required: ['overallScore', 'focusHeadline', 'vocalRange', 'avgCents', 'dimensions', 'coachSummary', 'issues', 'primaryDrill'],
  properties: {
    overallScore: { type: 'INTEGER' },
    focusHeadline: { type: 'STRING' },
    vocalRange: { type: 'STRING' },
    avgCents: { type: 'INTEGER' },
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
          title: { type: 'STRING' },
          why: { type: 'STRING' },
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
        steps: { type: 'ARRAY', items: { type: 'STRING' } },
      },
    },
  },
};

function corsHeaders(origin, extra = {}) {
  const allow = ALLOWED_ORIGINS.has(origin) ? origin : 'https://x573447800-star.github.io';
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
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
        },
      }),
    });
    if (!resp.ok) return { calibrated: false, answers: null };
    const data = await resp.json();
    const answers = data?.answers || null;
    if (!answers) return { calibrated: false, answers: null };
    return {
      calibrated: true,
      breathLeakProb: Number((answers.breath_leak?.noul ?? 0).toFixed(3)),
      larynxStrainProb: Number((answers.larynx_strain?.noul ?? 0).toFixed(3)),
      registerBreakProb: Number((answers.register_break?.noul ?? 0).toFixed(3)),
      resonanceChoice: answers.resonance_placement?.choice || 'focused_ring',
      resonanceConfidence: Number((answers.resonance_placement?.confidence ?? 0).toFixed(3)),
    };
  } catch {
    return { calibrated: false, answers: null };
  }
}

function buildJointVocalPrompt(metrics, lang = 'zh') {
  const isEn = lang === 'en';
  const langInstruction = isEn
    ? 'Output ALL text fields strictly in natural, direct, warm vocal-coach English (no robotic clichés, no em dashes).'
    : '请全程使用自然、直接、有温度的真人声乐老师简体中文输出所有文本字段（禁止套话彩虹屁）。';

  const digestText = JSON.stringify(metrics || {}, null, 2);

  return `你是一位从业 15 年、耳朵极毒但说话真诚实在的一线声乐老师。你现在同时拥有两份一手证据：
1. 眼前这段真实人声清唱音频（请用耳朵仔细听：音准、气息漏气与支撑、共鸣位置前靠/闷暗/扁白/明亮集中、喉位上提挤卡还是松弛稳定、换声区是否断层翻假声或真声硬扯）；
2. 前端 5 维声学显微镜对同一段音频的物理测量数据（含 LPC 共振峰 F1/F2/F3、声门闭合厚度 H1-H2、HNR 谐噪比、2.5–3.4kHz 歌手共振峰与聚焦度、去颤音 Jitter/Shimmer 与换声突变点；仅供参考，最终以你真实听到的听感为准）：
${digestText}

严格诊断原则（必须遵守）：
1. **绝对诚实、说真话（禁止彩虹屁）**：
   - 按专业标准在 35–96 之间如实打分；status 仅允许 "good" | "warn" | "issue"。
   - 切勿把健康明亮的混声金属芯误判成“挤卡”；真正的挤卡是发扁发紧、喉咙顶死、气息发僵。
2. **覆盖全部 5 大核心维度（dimensions）并尽量精确到秒与唱到的具体字词**：
   - pitch（音准）、breath（气息）、resonance（共鸣）、larynx（喉位）、register（换声）。
   - 若录音未唱到高音换声区，register 应诚实说明“本次主要在中低音舒适区，过渡平稳，可上行唱高音复测”。
3. **2 分钟急救练声处方（primaryDrill）必须自然融入这套实战 6 句黄金口诀**（按最核心病灶精选最对症的 3 步）：
   - 放松身体、肩膀与下巴 / Relax shoulders, jaw, and neck first
   - 用轻微“哭泣”的表情让喉咙打开 / Subtle "cry" expression to drop the larynx and open the throat
   - 气息吸到哪就从哪里发声 / Initiate sound from the exact low spot where your breath lands
   - 把声音位置轻轻挂在鼻梁上 / Hang vocal placement lightly on the bridge of your nose
   - 用平稳的气流带出声音 / Let steady airflow carry the sound out
   - 声音轻一点（收轻 30%） / Sing 30% lighter

LANGUAGE REQUIREMENT: ${langInstruction}
严格只返回合法 JSON（无 Markdown 包裹），字段必须匹配 Schema（含 overallScore、focusHeadline、vocalRange、avgCents、dimensions.{pitch,breath,resonance,larynx,register}、coachSummary、issues、primaryDrill）。`;
}

// 结合 Decision-2 校准概率与 Transcribe-1 逐词时间戳做防通胀锚定和词对齐
function refineWithCalibrationAndWords(parsed, calibration, words) {
  if (!parsed || typeof parsed !== 'object') return parsed;
  const dims = parsed.dimensions || {};

  if (calibration?.calibrated) {
    // 若 Decision-2 高置信度检出挤卡/漏气/断层，防止主模型给出虚高彩虹屁分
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
          engine: 'google-2026-3core-audio',
          geminiConfigured: Boolean(env.GEMINI_API_KEY),
          dailyLimit: Number(env.DAILY_LIMIT || DAILY_LIMIT_PER_IP),
          models: GEMINI_COACH_MODELS.map((m) => m.id),
          transcribeModel: TRANSCRIBE_MODEL,
          decisionModel: DECISION_MODEL,
        },
        200,
        origin
      );
    }

    if (request.method === 'POST' && url.pathname === '/api/analyze') {
      if (origin && !ALLOWED_ORIGINS.has(origin)) {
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

      const audioBase64 = String(body.audioBase64 || '');
      if (!audioBase64 || audioBase64.length > MAX_AUDIO_BASE64_LEN) {
        return jsonResp({ ok: false, error: 'Missing or oversized audio payload (max 6MB)' }, 400, origin);
      }

      const cleanMime = String(body.mimeType || 'audio/wav').split(';')[0].trim() || 'audio/wav';
      const lang = body.lang === 'en' ? 'en' : 'zh';
      const prompt = buildJointVocalPrompt(body.metrics || {}, lang);

      // 并行发射：逐词时间戳 (Transcribe 1) + 校准量表 (Decision 2) + 5 维主听诊 (Gemini 4 Hydrogen / Flash-Lite)
      const transcribePromise = runWordTranscribe(env.GEMINI_API_KEY, audioBase64, cleanMime);
      const decisionPromise = runDecisionCalibration(env.GEMINI_API_KEY, audioBase64, cleanMime);

      let coachParsed = null;
      let usedModel = null;
      for (const spec of GEMINI_COACH_MODELS) {
        try {
          const resp = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${spec.id}:generateContent`,
            {
              method: 'POST',
              signal: AbortSignal.timeout(spec.timeoutMs),
              headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': env.GEMINI_API_KEY,
              },
              body: JSON.stringify({
                contents: [
                  {
                    parts: [
                      { text: prompt },
                      { inline_data: { mime_type: cleanMime, data: audioBase64 } },
                    ],
                  },
                ],
                generationConfig: {
                  responseMimeType: 'application/json',
                  responseSchema: REPORT_RESPONSE_SCHEMA,
                  thinkingConfig: { thinkingLevel: spec.thinkingLevel },
                },
              }),
            }
          );
          if (!resp.ok) continue;
          const data = await resp.json();
          const text = data?.candidates?.[0]?.content?.parts?.find((p) => typeof p.text === 'string')?.text;
          if (!text) continue;
          coachParsed = JSON.parse(text);
          usedModel = spec.id;
          break;
        } catch {}
      }

      if (!coachParsed) {
        return jsonResp({ ok: false, error: 'Upstream Gemini audio models unavailable' }, 502, origin);
      }

      const [trRes, decRes] = await Promise.all([transcribePromise, decisionPromise]);
      const finalReport = refineWithCalibrationAndWords(coachParsed, decRes, trRes.words);

      return jsonResp(
        {
          ok: true,
          report: { ...finalReport, mode: `Gemini Audio (${usedModel})` },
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
