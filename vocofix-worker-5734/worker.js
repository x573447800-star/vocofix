// VocoFix 3.0 Cloudflare Worker — 零成本公网真 AI 联合听音安全代理
// 功能：云端 Secret 锁死 GEMINI_API_KEY + 严格 CORS 白名单 + 单 IP 每日 5 次限免防刷 + 3 模型自动兜底

const ALLOWED_ORIGINS = new Set([
  'https://x573447800-star.github.io',
  'http://127.0.0.1:3456',
  'http://localhost:3456',
]);

const GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-3.8-flash', 'gemini-3-flash-preview'];
const DAILY_LIMIT_PER_IP = 5;
const MAX_AUDIO_BASE64_LEN = 8 * 1024 * 1024; // 约 6MB 原始音频

const REPORT_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  required: ['overallScore', 'vocalRange', 'avgCents', 'scores', 'coachSummary', 'issues', 'primaryDrill'],
  properties: {
    overallScore: { type: 'INTEGER' },
    vocalRange: { type: 'STRING' },
    avgCents: { type: 'INTEGER' },
    scores: {
      type: 'OBJECT',
      required: ['pitchAccuracy', 'throatRelaxation', 'breathSupport', 'registerBlend'],
      properties: {
        pitchAccuracy: { type: 'INTEGER' },
        throatRelaxation: { type: 'INTEGER' },
        breathSupport: { type: 'INTEGER' },
        registerBlend: { type: 'INTEGER' },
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

function buildJointVocalPrompt(metrics, lang = 'zh') {
  const isEn = lang === 'en';
  const langInstruction = isEn
    ? 'Output ALL text fields strictly in natural, direct, warm vocal-coach English (no robotic clichés, no em dashes).'
    : '请全程使用自然、直接、有温度的真人声乐老师简体中文输出所有文本字段（禁止套话彩虹屁）。';

  const digestText = JSON.stringify(metrics || {}, null, 2);

  return `你是一位从业 15 年、耳朵极毒但说话真诚实在的一线声乐老师。你现在同时拥有两份一手证据：
1. 眼前这段真实人声清唱音频（请用耳朵仔细听：真实的音色质感、歌词咬字、哪一秒漏气/声带闭合松、哪一秒喉位上提挤卡、哪一秒尾音气息下沉或换声断层）；
2. 前端 DSP 声学显微镜对同一段音频的客观物理测量结果（仅供参考与辅助定位，最终必须以你真实听到的听感为主）：
${digestText}

严格诊断原则（必须遵守）：
1. **绝对诚实、说真话（禁止彩虹屁）**：
   - 严禁盲目给高分！按真实专业标准在 **35–96** 之间如实打分：
     - 专业稳定、音准扎实且松弛：86–95；
     - 唱得不错但有明显可听短板（如局部漏气、尾音微沉、换声小瑕疵）：68–84；
     - 明显跑调、严重挤卡嘶吼或气虚失控：40–67。
2. **听出具体细节，精确到秒（能听清歌词时务必点出具体唱到的字/词）**：
   - 例如：“0:06 唱到「胸膛」那个长音尾端明显漏气并下沉”或“0:04.2 高音收尾喉位顶紧发扁”。
   - 绝不能写放之四海而皆准的空话。
3. **语气像真实琴房老师**：
   - 总评先用 1 句说出你**真听出来的一个亮点**（如音色自然、中音区放松、乐感不错），紧接着直接点透最核心的 1–2 个真问题与为什么会这样。
4. **2 分钟急救练声处方（primaryDrill）必须自然融入这套经过实战验证的 6 条声乐老师急救口诀**（按最核心病灶挑选最对症的 3 步，不硬凑）：
   - 放松身体 / Relax shoulders, jaw, and neck first
   - 哭泣的表情让喉咙打开 / Subtle "cry / sob" expression to drop the larynx and open the throat
   - 气息吸到哪就从哪里发声 / Initiate sound from the exact low spot where your breath lands
   - 声音位置挂在鼻子上 / Hang vocal placement lightly on the bridge of your nose
   - 用气带出声音 / Let steady airflow carry the sound out
   - 声音轻一点 / Sing lighter (dial volume down 20–30%)

LANGUAGE REQUIREMENT: ${langInstruction}
严格只返回合法 JSON（无 Markdown 包裹），字段结构如下：
{
  "overallScore": number,
  "vocalRange": "A3 – G4",
  "avgCents": number,
  "scores": {
    "pitchAccuracy": number,
    "throatRelaxation": number,
    "breathSupport": number,
    "registerBlend": number
  },
  "coachSummary": "2–3 sentences: 1 genuine observed strength + straight-shooting diagnosis of the main technical bottleneck.",
  "issues": [
    {
      "timestamp": "0:06.0",
      "timestampSec": 6.0,
      "badge": "简短标签（2–5字，如：尾音漏气下沉 / 高音喉位偏紧）",
      "title": "精确到秒与具体字词/音高的问题标题",
      "why": "从声带闭合/气息/喉位/音准的发声原理说清原因，并结合听觉细节。"
    }
  ],
  "primaryDrill": {
    "id": "wakeup | cry | breath | pitch | passaggio",
    "name": "最对症的 2 分钟急救练声法名称",
    "targetIssue": "对应解决的首要病灶",
    "steps": ["具体动作步骤 1", "具体动作步骤 2", "具体动作步骤 3"]
  }
}`;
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
          geminiConfigured: Boolean(env.GEMINI_API_KEY),
          dailyLimit: Number(env.DAILY_LIMIT || DAILY_LIMIT_PER_IP),
          models: GEMINI_MODELS,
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

      const cleanMime = String(body.mimeType || 'audio/webm').split(';')[0].trim() || 'audio/webm';
      const lang = body.lang === 'en' ? 'en' : 'zh';
      const prompt = buildJointVocalPrompt(body.metrics || {}, lang);

      for (const model of GEMINI_MODELS) {
        try {
          const resp = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
            {
              method: 'POST',
              signal: AbortSignal.timeout(12000),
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
                  temperature: 0.25,
                },
              }),
            }
          );
          if (!resp.ok) continue;
          const data = await resp.json();
          const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
          if (!text) continue;
          const parsed = JSON.parse(text);
          return jsonResp(
            { ok: true, report: { ...parsed, mode: `gemini-multimodal-audio (${model})` } },
            200,
            origin,
            {
              'X-RateLimit-Limit': String(limit),
              'X-RateLimit-Remaining': String(quota.remaining),
            }
          );
        } catch {}
      }

      return jsonResp({ ok: false, error: 'Upstream Gemini models unavailable' }, 502, origin);
    }

    return jsonResp({ ok: false, error: 'Not found' }, 404, origin);
  },
};
