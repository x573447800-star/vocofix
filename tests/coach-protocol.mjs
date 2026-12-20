// node tests/coach-protocol.mjs
// 校验 VocalCoachBench 协议增强：7 类归一化、0–5 标尺锚定、1:1 诊断↔处方绑定、声乐安全护栏、Decision-2 防通胀钳制与逐词对齐
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  VOCAL_CATEGORIES,
  VOCAL_PARENT_CATEGORY,
  normalizeCategory,
  tierToScoreBounds,
  auditPrescriptionSafety,
  buildJointVocalPrompt,
  buildPairwisePrompt,
  normalizeCoachReport,
  refineWithCalibrationAndWords,
} from '../vocofix-worker-5734/worker.js';

// 1. 7 大标准分类与别名映射
assert.deepEqual(VOCAL_CATEGORIES, [
  'PITCH', 'RHYTHM', 'DICTION', 'BREATH', 'PHONATION', 'TECHNIQUE', 'EXPRESSION',
]);
assert.equal(normalizeCategory('VOCALIZATION'), 'PHONATION');
assert.equal(normalizeCategory('pitch-accuracy'), 'PITCH');
assert.equal(normalizeCategory('articulation'), 'DICTION');
assert.equal(normalizeCategory('timing'), 'RHYTHM');
assert.equal(normalizeCategory('passaggio'), 'TECHNIQUE');
assert.equal(normalizeCategory('dynamics'), 'EXPRESSION');
assert.equal(normalizeCategory('UNKNOWN_CAT'), null);
assert.equal(VOCAL_PARENT_CATEGORY.DICTION, 'DELIVERY');
assert.equal(VOCAL_PARENT_CATEGORY.RHYTHM, 'MUSICAL_ACCURACY');

// 2. Prompt 关键约束校验（防退化）
const zhPrompt = buildJointVocalPrompt({ avgCents: -18 }, 'zh');
for (const token of ['PITCH', 'RHYTHM', 'DICTION', 'BREATH', 'PHONATION', 'TECHNIQUE', 'EXPRESSION', 'qualityScore0to5', 'top3Issues', 'diagnosisClaims', 'prescriptionClaims', 'strengthClaims', '仅作可选工具箱', '严禁给出任何鼓励用力硬喊', '绝不按列表顺序凑数']) {
  assert.ok(zhPrompt.includes(token), `Prompt missing required token: ${token}`);
}
assert.ok(!zhPrompt.includes('必须自然融入这套实战 6 句黄金口诀'), 'Must not force 6 slogans into every prescription');
const pairwisePrompt = buildPairwisePrompt('zh');
assert.ok(pairwisePrompt.includes('Audio A') && pairwisePrompt.includes('Audio B') && pairwisePrompt.includes('winner'));

// 3. 0–5 阶梯标尺与百分制区间锚定
assert.deepEqual(tierToScoreBounds(2), { min: 50, max: 64, center: 57 });
assert.deepEqual(tierToScoreBounds(3), { min: 65, max: 77, center: 71 });
assert.deepEqual(tierToScoreBounds(4), { min: 78, max: 89, center: 83 });
assert.deepEqual(tierToScoreBounds(5), { min: 90, max: 96, center: 93 });

// 4. 声乐安全护栏：拦截危险建议，但放行否定警示语
const unsafeZh = auditPrescriptionSafety('高音上不去时直接猛压喉结硬喊出来', 'zh');
assert.equal(unsafeZh.safe, false);
assert.ok(unsafeZh.text.includes('吹唇') || unsafeZh.text.includes('哼鸣'));
const safeNegZh = auditPrescriptionSafety('注意避免猛压喉结，不要硬喊高音，保持下巴松弛', 'zh');
assert.equal(safeNegZh.safe, true);
const unsafeEn = auditPrescriptionSafety('Push harder from your throat and yell the high note', 'en');
assert.equal(unsafeEn.safe, false);
const safeNegEn = auditPrescriptionSafety('Do not push harder from your throat; keep volume lighter.', 'en');
assert.equal(safeNegEn.safe, true);

// 5. normalizeCoachReport：类别修复、pN->dN 自动修复、危险处方覆盖、issues 回填
const raw = {
  qualityScore0to5: 3.0,
  scoreConfidence: 1.4,
  overallScore: 95, // 故意给虚高分数，应被 tier 3 钳制到 <= 77
  top3Issues: ['VOCALIZATION', 'pitch', 'PITCH', 'DICTION', 'RHYTHM'],
  top3IssueConfidences: [0.91, 0.85, 0.8, 0.62, 0.5],
  dimensions: {
    pitch: { status: 'good', score: 88, badge: '音准稳', tip: '不错', timestampSec: 2.1 },
    breath: { status: 'good', score: 85, badge: '气息够', tip: '稳', timestampSec: 5.0 },
    resonance: { status: 'good', score: 82, badge: '明亮', tip: '清晰' },
    larynx: { status: 'good', score: 90, badge: '松弛', tip: '稳定', timestampSec: 4.1 },
    register: { status: 'good', score: 84, badge: '顺滑', tip: '连贯' },
  },
  diagnosisClaims: [
    { id: 'd1', category: 'VOCALIZATION', badge: '高音发紧', text: '0:04.1 高音喉位顶紧发扁', why: '咬字横扯且音量推过头', timestampSec: 4.1, confidence: 0.9 },
    { id: 'd2', category: 'DICTION', badge: '咬字偏闷', text: '0:05.0 「胸膛」开口度不足', why: '舌根后缩压暗元音', timestampSec: 5.0, confidence: 0.78 },
  ],
  prescriptionClaims: [
    { id: 'p1', targetDiagnosisId: '', category: 'PHONATION', text: '高音处直接硬喊顶上去', drillId: 'cry', reps: '3次', confidence: 0.88 },
    { id: 'p2', targetDiagnosisId: 'd2', category: 'DICTION', text: '把「膛」字改成轻微哈欠垂直打开口腔唱 3 遍', reps: '3 遍', confidence: 0.8 },
  ],
  strengthClaims: [
    { id: 's1', category: 'PITCH', text: '开头两句音高中心很稳', timestampSec: 2.1, confidence: 0.86 },
  ],
  primaryDrill: { id: 'cry', name: '哭泣减压滑音', targetIssue: '高音发紧', steps: ['放松肩颈', '猛压喉结硬喊'] },
};

const norm = normalizeCoachReport(raw, 'zh');
assert.equal(norm.overallScore, 77, 'tier 3 must clamp inflated 95 score down to 77');
assert.equal(norm.scoreConfidence, 1);
assert.deepEqual(norm.top3Issues, ['PHONATION', 'PITCH', 'DICTION']);
assert.equal(norm.prescriptionClaims[0].targetDiagnosisId, 'd1', 'p1 should auto-link to d1');
assert.ok(norm.prescriptionClaims[0].safetyFlag, 'unsafe p1 must be flagged');
assert.ok(norm.normalizationAudit.safetyOverrides >= 2, 'both p1 and primaryDrill step must be sanitized');
assert.equal(norm.issues.length, 2);
assert.equal(norm.issues[0].priorityRank, 1);
assert.equal(norm.issues[0].category, 'PHONATION');
assert.equal(norm.issues[0].prescriptionId, 'p1');
assert.equal(norm.issues[1].prescription.includes('轻微哈欠'), true);
assert.equal(norm.primaryDrill.targetDiagnosisId, 'd1');

// 6. Decision-2 多模态校准防通胀 + 逐词时间戳对齐（含 strengthClaims / issues / dimensions）
const refined = refineWithCalibrationAndWords(
  norm,
  {
    calibrated: true,
    pitchInstabilityProb: 0.81,
    larynxStrainProb: 0.85,
    breathLeakProb: 0.2,
    registerBreakProb: 0.1,
    qualityTier: 2,
    qualityTierConfidence: 0.78,
  },
  [
    { word: '微风', startSec: 1.9, endSec: 2.3 },
    { word: '天空', startSec: 3.9, endSec: 4.3 },
    { word: '胸膛', startSec: 4.8, endSec: 5.2 },
  ]
);
assert.equal(refined.dimensions.pitch.score, 68);
assert.equal(refined.dimensions.pitch.status, 'warn');
assert.equal(refined.dimensions.larynx.score, 68);
assert.equal(refined.qualityScore0to5, 2.4);
assert.ok(refined.overallScore <= 64, `tier 2.4 calibration must cap overallScore <= 64, got ${refined.overallScore}`);
assert.equal(refined.dimensions.pitch.word, '微风');
assert.equal(refined.issues[0].word, '天空');
assert.equal(refined.issues[1].word, '胸膛');
assert.equal(refined.strengthClaims[0].word, '微风');

// 7. server.js 与 worker.js 同源 Prompt & public/app.js XSS 转义校验
const serverSrc = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
assert.ok(serverSrc.includes("from './vocofix-worker-5734/worker.js'"), 'server.js must reuse worker.js prompt/normalizer');
assert.ok(serverSrc.includes('/api/compare'), 'server.js must expose /api/compare');
const appSrc = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
assert.ok(appSrc.includes('vcbStrengthBox') && appSrc.includes('escHtml(issue.title)'), 'app.js must render VCB cards safely');

console.log('Passed VocalCoachBench protocol, safety guard, calibration clamp, word alignment, and XSS checks.');
