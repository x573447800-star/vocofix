import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { buildLocalCoachReport } from './public/coach-engine.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const LEADS_FILE = path.join(DATA_DIR, 'smoke-test-leads.json');
const GEMINI_KEY_FILE = path.join(os.homedir(), '.config', 'vocalcheck', 'gemini.key');
const PORT = Number(process.env.PORT || 3456);

const GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-3.8-flash', 'gemini-3-flash-preview'];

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

function getGeminiApiKey() {
  if (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim()) {
    return process.env.GEMINI_API_KEY.trim();
  }
  try {
    if (fs.existsSync(GEMINI_KEY_FILE)) {
      const k = fs.readFileSync(GEMINI_KEY_FILE, 'utf8').trim();
      if (k) return k;
    }
  } catch {}
  return '';
}

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(LEADS_FILE)) {
  fs.writeFileSync(LEADS_FILE, JSON.stringify({ events: [], leads: [] }, null, 2), 'utf8');
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
};

function readStore() {
  try {
    return JSON.parse(fs.readFileSync(LEADS_FILE, 'utf8'));
  } catch {
    return { events: [], leads: [] };
  }
}

function writeStore(data) {
  fs.writeFileSync(LEADS_FILE, JSON.stringify(data, null, 2), 'utf8');
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(JSON.stringify(payload));
}

function parseBody(req, maxBytes = 10 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

// 构造「声学硬指标 + 真耳朵原声听音」联合声乐诊断 Prompt（专业说真话，绝不乱给假高分）
export function buildJointVocalPrompt(metrics, lang = 'zh') {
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

async function analyzeWithGeminiIfConfigured(audioBase64, mimeType, metrics, lang = 'zh') {
  const apiKey = getGeminiApiKey();
  if (!apiKey || !audioBase64) return null;

  const cleanMime = String(mimeType || 'audio/webm').split(';')[0].trim() || 'audio/webm';
  const prompt = buildJointVocalPrompt(metrics, lang);

  for (const model of GEMINI_MODELS) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
      const resp = await fetch(url, {
        method: 'POST',
        signal: AbortSignal.timeout(12000),
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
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
      });

      if (!resp.ok) {
        console.error(`[Gemini ${model} error]`, resp.status, (await resp.text()).slice(0, 200));
        continue;
      }
      const json = await resp.json();
      const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!text) continue;
      const parsed = JSON.parse(text);
      return { ...parsed, mode: `gemini-multimodal-audio (${model})` };
    } catch (err) {
      console.error(`[Gemini ${model} exception]`, err.message);
    }
  }
  return null;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://localhost:${PORT}`);

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    res.end();
    return;
  }

  // API 1: 双引擎联合声乐诊断接口
  if (req.method === 'POST' && url.pathname === '/api/analyze') {
    try {
      const body = await parseBody(req);
      const metrics = body.metrics || {};

      if (body.audioBase64) {
        try {
          const ext = (body.mimeType || '').includes('mp4') ? 'm4a' : 'webm';
          fs.writeFileSync(
            path.join(DATA_DIR, `last-debug-recording.${ext}`),
            Buffer.from(body.audioBase64, 'base64')
          );
        } catch {}
      }

      const store = readStore();
      store.events.push({
        type: 'diagnostic_run',
        source: body.source || 'mic',
        ts: new Date().toISOString(),
      });
      writeStore(store);

      const lang = body.lang === 'en' ? 'en' : 'zh';
      let result = null;
      try {
        result = await analyzeWithGeminiIfConfigured(body.audioBase64, body.mimeType, metrics, lang);
      } catch {
        result = null;
      }
      if (!result) {
        result = buildLocalCoachReport(metrics, lang);
      }
      return sendJson(res, 200, { ok: true, report: result });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  // API 2: 付费意向 / Waitlist 邮箱收集
  if (req.method === 'POST' && url.pathname === '/api/lead') {
    try {
      const body = await parseBody(req, 64 * 1024);
      const store = readStore();
      if (body.eventType) {
        store.events.push({
          type: String(body.eventType),
          plan: body.plan || null,
          ts: new Date().toISOString(),
        });
      }
      if (body.email) {
        const email = String(body.email).trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          return sendJson(res, 400, { ok: false, error: 'Please enter a valid email address.' });
        }
        store.leads.push({
          email,
          goal: String(body.goal || '').slice(0, 200),
          plan: body.plan || '$9.99/mo',
          ts: new Date().toISOString(),
        });
      }
      writeStore(store);
      return sendJson(res, 200, {
        ok: true,
        totalLeads: store.leads.length,
        totalRuns: store.events.filter((e) => e.type === 'diagnostic_run').length,
      });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  // API 3: 转化与引擎健康看板
  if (req.method === 'GET' && url.pathname === '/api/stats') {
    const store = readStore();
    const runs = store.events.filter((e) => e.type === 'diagnostic_run').length;
    const pricingClicks = store.events.filter((e) => e.type === 'pricing_click').length;
    return sendJson(res, 200, {
      ok: true,
      diagnosticRuns: runs,
      pricingClicks,
      waitlistLeads: store.leads.length,
      conversionRate: runs > 0 ? `${((store.leads.length / runs) * 100).toFixed(1)}%` : '0.0%',
      geminiEnabled: Boolean(getGeminiApiKey()),
      models: GEMINI_MODELS,
    });
  }

  // 静态文件服务
  const relPath = url.pathname === '/' ? '/index.html' : url.pathname;
  const filePath = path.join(PUBLIC_DIR, path.normalize(relPath).replace(/^(\.\.[/\\])+/, ''));
  if (!filePath.startsWith(PUBLIC_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
  });
  fs.createReadStream(filePath).pipe(res);
});

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`VocoFix 3.0 running at http://127.0.0.1:${PORT} (Gemini: ${Boolean(getGeminiApiKey())})`);
  });
}
