import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { buildLocalCoachReport } from './public/coach-engine.js';
import {
  buildJointVocalPrompt,
  buildPairwisePrompt,
  normalizeCoachReport,
} from './vocofix-worker-5734/worker.js';

export { buildJointVocalPrompt, buildPairwisePrompt, normalizeCoachReport };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const LEADS_FILE = path.join(DATA_DIR, 'smoke-test-leads.json');
const GEMINI_KEY_FILE = path.join(os.homedir(), '.config', 'vocalcheck', 'gemini.key');
const PORT = Number(process.env.PORT || 3456);

const GEMINI_MODELS = [
  { id: 'gemini-4-hydrogen', thinkingLevel: 'LOW', timeoutMs: 12000 },
  { id: 'gemini-3.5-flash-lite', thinkingLevel: 'MINIMAL', timeoutMs: 10000 },
  { id: 'gemini-3.8-flash', thinkingLevel: 'LOW', timeoutMs: 10000 },
];

const DIM_ITEM_SCHEMA = {
  type: 'OBJECT',
  required: ['status', 'score', 'badge', 'tip'],
  properties: {
    status: { type: 'STRING' },
    score: { type: 'INTEGER' },
    badge: { type: 'STRING' },
    tip: { type: 'STRING' },
    timestampSec: { type: 'NUMBER' },
    word: { type: 'STRING' },
    confidence: { type: 'NUMBER' },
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
          id: { type: 'STRING' },
          category: { type: 'STRING' },
          badge: { type: 'STRING' },
          text: { type: 'STRING' },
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
          id: { type: 'STRING' },
          targetDiagnosisId: { type: 'STRING' },
          category: { type: 'STRING' },
          text: { type: 'STRING' },
          drillId: { type: 'STRING' },
          reps: { type: 'STRING' },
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
          id: { type: 'STRING' },
          category: { type: 'STRING' },
          text: { type: 'STRING' },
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
    winner: { type: 'STRING' },
    confidence: { type: 'NUMBER' },
    rationale: { type: 'STRING' },
    improvedAreas: { type: 'ARRAY', items: { type: 'STRING' } },
    remainingIssues: { type: 'ARRAY', items: { type: 'STRING' } },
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

async function callGeminiAudioChain(parts, schema) {
  const apiKey = getGeminiApiKey();
  if (!apiKey) return null;

  for (const spec of GEMINI_MODELS) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${spec.id}:generateContent`;
      const resp = await fetch(url, {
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
      });

      if (!resp.ok) {
        console.error(`[Gemini ${spec.id} error]`, resp.status, (await resp.text()).slice(0, 200));
        continue;
      }
      const json = await resp.json();
      const text = json?.candidates?.[0]?.content?.parts?.find((p) => typeof p.text === 'string')?.text;
      if (!text) continue;
      return { parsed: JSON.parse(text), model: spec.id };
    } catch (err) {
      console.error(`[Gemini ${spec.id} exception]`, err.message);
    }
  }
  return null;
}

async function analyzeWithGeminiIfConfigured(audioBase64, mimeType, metrics, lang = 'zh') {
  if (!audioBase64) return null;
  const cleanMime = String(mimeType || 'audio/webm').split(';')[0].trim() || 'audio/webm';
  const prompt = buildJointVocalPrompt(metrics, lang);
  const res = await callGeminiAudioChain(
    [
      { text: prompt },
      { inline_data: { mime_type: cleanMime, data: audioBase64 } },
    ],
    REPORT_RESPONSE_SCHEMA
  );
  if (!res) return null;
  const normalized = normalizeCoachReport(res.parsed, lang);
  return {
    ...normalized,
    protocol: 'vocalcoachbench-v1',
    mode: `gemini-multimodal-audio (${res.model})`,
  };
}

async function compareWithGeminiIfConfigured(audioABase64, mimeA, audioBBase64, mimeB, lang = 'zh') {
  if (!audioABase64 || !audioBBase64) return null;
  const cleanA = String(mimeA || 'audio/wav').split(';')[0].trim() || 'audio/wav';
  const cleanB = String(mimeB || 'audio/wav').split(';')[0].trim() || 'audio/wav';
  const res = await callGeminiAudioChain(
    [
      { text: buildPairwisePrompt(lang) },
      { text: 'Audio A:' },
      { inline_data: { mime_type: cleanA, data: audioABase64 } },
      { text: 'Audio B:' },
      { inline_data: { mime_type: cleanB, data: audioBBase64 } },
    ],
    COMPARE_RESPONSE_SCHEMA
  );
  if (!res) return null;
  const winner = String(res.parsed?.winner || '').trim().toUpperCase() === 'B' ? 'B' : 'A';
  return {
    winner,
    confidence: Math.max(0, Math.min(1, Number(res.parsed?.confidence ?? 0.65))),
    rationale: String(res.parsed?.rationale || '').trim(),
    improvedAreas: Array.isArray(res.parsed?.improvedAreas) ? res.parsed.improvedAreas.slice(0, 3) : [],
    remainingIssues: Array.isArray(res.parsed?.remainingIssues) ? res.parsed.remainingIssues.slice(0, 2) : [],
    mode: `gemini-pairwise (${res.model})`,
  };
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

  // API 1b: 成对 A/B 盲听对比（对应 VocalCoachBench direct_pairwise 协议）
  if (req.method === 'POST' && url.pathname === '/api/compare') {
    try {
      const body = await parseBody(req, 12 * 1024 * 1024);
      const lang = body.lang === 'en' ? 'en' : 'zh';
      const cmp = await compareWithGeminiIfConfigured(
        body.audioABase64,
        body.mimeTypeA,
        body.audioBBase64,
        body.mimeTypeB,
        lang
      );
      if (!cmp) {
        return sendJson(res, 503, { ok: false, error: 'Gemini pairwise comparison unavailable' });
      }
      return sendJson(res, 200, { ok: true, comparison: cmp });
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
      models: GEMINI_MODELS.map((m) => m.id),
      protocol: 'vocalcoachbench-v1',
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
