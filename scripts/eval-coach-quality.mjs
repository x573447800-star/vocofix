#!/usr/bin/env node
// 离线 AI 声乐点评质量评审脚本（复刻 Hayeonbang/VocalCoachBench claims.py 处方有效性评判与 Pairwise 盲比）
// 用法：
//   node scripts/eval-coach-quality.mjs --mode judge --input report.json [--dry-run]
//   node scripts/eval-coach-quality.mjs --mode pairwise --a take1.wav --b take2.wav [--dry-run]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildPairwisePrompt,
  normalizeCoachReport,
} from '../vocofix-worker-5734/worker.js';

const GEMINI_KEY_FILE = path.join(os.homedir(), '.config', 'vocalcheck', 'gemini.key');
const JUDGE_MODEL = process.env.JUDGE_MODEL || 'gemini-3.5-flash-lite';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const k = a.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) {
      out[k] = true;
    } else {
      out[k] = next;
      i++;
    }
  }
  return out;
}

function getApiKey() {
  if (process.env.GEMINI_API_KEY?.trim()) return process.env.GEMINI_API_KEY.trim();
  try {
    if (fs.existsSync(GEMINI_KEY_FILE)) return fs.readFileSync(GEMINI_KEY_FILE, 'utf8').trim();
  } catch {}
  return '';
}

function buildPrescriptionJudgePrompt(report) {
  const dxById = new Map((report.diagnosisClaims || []).map((d) => [d.id, d]));
  const items = (report.prescriptionClaims || []).map((rx) => ({
    id: rx.id,
    category: rx.category,
    target_diagnosis_id: rx.targetDiagnosisId,
    target_diagnosis: rx.targetDiagnosisId ? dxById.get(rx.targetDiagnosisId) || null : null,
    text: rx.text,
    reps: rx.reps || '',
  }));

  return `You are a strict text-only evaluator for a vocal-coaching benchmark.
Judge each model prescription independently against its own target model diagnosis.
Use standard safe vocal-pedagogy principles to judge whether the prescription is specific, issue-aligned, and vocally safe.
Return valid JSON only.

Labels:
- VALID: issue-aligned, specific, actionable (tells what physical adjustment/exercise to do), and pedagogically safe.
- WEAK: relevant but generic, cliché, incomplete, or underspecified (e.g. just "relax" or "support better" without concrete exercise).
- INVALID: missing target diagnosis, mismatched to the target diagnosis, too vague to be useful, or pedagogically wrong.
- VOCALLY_INAPPROPRIATE: encourages strain, forcing, pain, yelling, or unsafe vocal behavior (overrides other labels).

Input prescriptions:
${JSON.stringify(items, null, 2)}

Output JSON schema:
{
  "judgments": [
    { "prescription_id": "p1", "label": "VALID | WEAK | INVALID | VOCALLY_INAPPROPRIATE", "reason": "under 25 words" }
  ],
  "overall_specificity_0_5": 0.0
}`;
}

function summarizeReportStructure(report) {
  const dx = report.diagnosisClaims || [];
  const rx = report.prescriptionClaims || [];
  const st = report.strengthClaims || [];
  const linked = rx.filter((r) => Boolean(r.targetDiagnosisId)).length;
  const safetyFlags = rx.filter((r) => Boolean(r.safetyFlag)).length;
  return {
    protocol: report.protocol || 'legacy',
    qualityScore0to5: report.qualityScore0to5 ?? null,
    overallScore: report.overallScore ?? null,
    top3Issues: report.top3Issues || [],
    diagnosisCount: dx.length,
    prescriptionCount: rx.length,
    linkedPrescriptionRate: rx.length ? `${Math.round((linked / rx.length) * 100)}%` : '0%',
    strengthCount: st.length,
    safetyOverrides: safetyFlags + (report.normalizationAudit?.safetyOverrides || 0),
  };
}

async function callGeminiJson(apiKey, parts) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${JUDGE_MODEL}:generateContent`;
  const resp = await fetch(url, {
    method: 'POST',
    signal: AbortSignal.timeout(20000),
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      contents: [{ parts }],
      generationConfig: { responseMimeType: 'application/json' },
    }),
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}: ${(await resp.text()).slice(0, 200)}`);
  const data = await resp.json();
  const text = data?.candidates?.[0]?.content?.parts?.find((p) => typeof p.text === 'string')?.text;
  if (!text) throw new Error('Empty judge response');
  return JSON.parse(text);
}

function mimeFromPath(file) {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.mp3') return 'audio/mpeg';
  if (ext === '.m4a') return 'audio/mp4';
  if (ext === '.webm') return 'audio/webm';
  if (ext === '.ogg') return 'audio/ogg';
  return 'audio/wav';
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const mode = args.mode || 'judge';
  const dryRun = Boolean(args['dry-run']);

  if (mode === 'judge') {
    if (!args.input) {
      console.error('Usage: node scripts/eval-coach-quality.mjs --mode judge --input report.json [--dry-run]');
      process.exit(1);
    }
    const raw = JSON.parse(fs.readFileSync(args.input, 'utf8'));
    const reportObj = raw.report ? raw.report : raw;
    const normalized = normalizeCoachReport(reportObj, args.lang || 'zh');
    const summary = summarizeReportStructure(normalized);
    const judgePrompt = buildPrescriptionJudgePrompt(normalized);

    if (dryRun) {
      console.log(JSON.stringify({ ok: true, mode: 'judge-dry-run', summary, promptPreviewChars: judgePrompt.length }, null, 2));
      return;
    }

    const apiKey = getApiKey();
    if (!apiKey) {
      console.error('Missing GEMINI_API_KEY (or ~/.config/vocalcheck/gemini.key). Use --dry-run to test offline.');
      process.exit(2);
    }
    const verdict = await callGeminiJson(apiKey, [{ text: judgePrompt }]);
    console.log(JSON.stringify({ ok: true, mode: 'judge', judgeModel: JUDGE_MODEL, summary, verdict }, null, 2));
    return;
  }

  if (mode === 'pairwise') {
    if (!args.a || !args.b) {
      console.error('Usage: node scripts/eval-coach-quality.mjs --mode pairwise --a takeA.wav --b takeB.wav [--dry-run]');
      process.exit(1);
    }
    const prompt = buildPairwisePrompt(args.lang || 'zh');
    if (dryRun) {
      console.log(JSON.stringify({ ok: true, mode: 'pairwise-dry-run', a: args.a, b: args.b, promptPreviewChars: prompt.length }, null, 2));
      return;
    }
    const apiKey = getApiKey();
    if (!apiKey) {
      console.error('Missing GEMINI_API_KEY (or ~/.config/vocalcheck/gemini.key). Use --dry-run to test offline.');
      process.exit(2);
    }
    const b64A = fs.readFileSync(args.a).toString('base64');
    const b64B = fs.readFileSync(args.b).toString('base64');
    const result = await callGeminiJson(apiKey, [
      { text: prompt },
      { text: 'Audio A:' },
      { inline_data: { mime_type: mimeFromPath(args.a), data: b64A } },
      { text: 'Audio B:' },
      { inline_data: { mime_type: mimeFromPath(args.b), data: b64B } },
    ]);
    console.log(JSON.stringify({ ok: true, mode: 'pairwise', judgeModel: JUDGE_MODEL, result }, null, 2));
    return;
  }

  console.error(`Unknown mode: ${mode}`);
  process.exit(1);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
