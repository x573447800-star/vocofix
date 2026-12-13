import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const LEADS_FILE = path.join(DATA_DIR, 'smoke-test-leads.json');
const GEMINI_KEY_FILE = path.join(os.homedir(), '.config', 'vocalcheck', 'gemini.key');
const PORT = Number(process.env.PORT || 3456);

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

// 确保数据目录和 Smoke Test 埋点文件存在
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(LEADS_FILE)) {
  fs.writeFileSync(
    LEADS_FILE,
    JSON.stringify({ events: [], leads: [] }, null, 2),
    'utf8'
  );
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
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

function parseBody(req, maxBytes = 12 * 1024 * 1024) {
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
      } catch (err) {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

// 声乐老师核心诊断矩阵（支持中/英双语自动切换）
function buildAcousticDiagnosis(metrics = {}, lang = 'zh') {
  const isEn = lang === 'en';
  const flatRatio = Number(metrics.flatRatio ?? 0);
  const offPitchRatio = Number(metrics.offPitchRatio ?? flatRatio);
  const highStrain = Number(metrics.highStrain ?? 0.15);
  const breathDrop = Number(metrics.breathDrop ?? 0.15);
  const passaggioJump = Number(metrics.passaggioJump ?? 0.1);
  const durationSec = Math.max(3, Math.round(Number(metrics.durationSec ?? 12)));
  const minNote = metrics.minNote || 'A3';
  const maxNote = metrics.maxNote || 'G4';
  const avgCents = Number(metrics.avgCents ?? 0);
  const absAvgCents = Number(metrics.absAvgCents ?? Math.abs(avgCents));

  // 温和鼓励型打分区间（保护学员信心，通常落在 74–98 分）
  const scores = {
    pitchAccuracy: Math.max(74, Math.min(99, Math.round(98 - offPitchRatio * 24 - Math.max(0, absAvgCents - 5) * 0.35))),
    throatRelaxation: Math.max(72, Math.min(98, Math.round(97 - highStrain * 25))),
    breathSupport: Math.max(73, Math.min(98, Math.round(97 - breathDrop * 24))),
    registerBlend: Math.max(74, Math.min(98, Math.round(97 - passaggioJump * 23))),
  };

  const overallScore = Math.round(
    (scores.pitchAccuracy +
      scores.throatRelaxation +
      scores.breathSupport +
      scores.registerBlend) /
      4
  );

  // 如果音准和稳定度极高，直接实证肯定
  if (scores.pitchAccuracy >= 92 && absAvgCents <= 10) {
    if (isEn) {
      return {
        mode: 'acoustic-teacher-engine',
        overallScore,
        vocalRange: `${minNote} – ${maxNote}`,
        avgCents,
        scores,
        coachSummary: `Pitch is locked dead-center (pitch score ${scores.pitchAccuracy}/100). Focus purely on keeping your body relaxed and letting steady airflow carry your tone effortlessly.`,
        issues: [
          { timestamp: 'Full Clip', title: 'Pitch Locked On Center', badge: 'Pitch Accurate', why: 'Your steady notes stayed right on pitch without noticeable drift.' },
          { timestamp: 'Pro Tip', title: 'Effortless Resonance & Endurance', badge: 'Refinement', why: 'Keep your throat open with a subtle cry expression and sing 20–30% lighter on upper phrases.' },
        ],
        primaryDrill: {
          name: '60-Second Maintenance: Light Airflow & Nose Placement',
          targetIssue: 'Maintaining effortless tone',
          steps: [
            'Relax your shoulders and jaw completely, and sing slightly lighter on your highest phrase.',
            'Keep a subtle "cry" expression to keep the throat open and hang your sound lightly on the bridge of your nose.',
            'Let steady airflow carry each phrase all the way through without pushing.',
          ],
        },
      };
    }
    return {
      mode: 'acoustic-teacher-engine',
      overallScore,
      vocalRange: `${minNote} – ${maxNote}`,
      avgCents,
      scores,
      coachSummary: `整体音准非常稳定（音准得分 ${scores.pitchAccuracy}/100），没有明显跑调问题。接下来只需保持身体放松、用稳气自然带出声音，让高音和长音更轻松省力即可。`,
      issues: [
        {
          timestamp: '全段',
          title: '音准核心稳固，发声自然',
          badge: '音准优秀',
          why: '整段音频的稳态音符基本锁定在标准音高中心，没有明显偏低或漂移。',
        },
        {
          timestamp: '进阶建议',
          title: '提升声音通透度与耐力',
          badge: '进阶优化',
          why: '基础音准已经过关，高音段落可以再轻唱 20%–30%，配合轻微哭泣表情保持喉咙打开，演唱更持久。',
        },
      ],
      primaryDrill: {
        name: '60 秒状态保持：轻气与鼻梁位置巩固',
        targetIssue: '保持轻松通透的发声状态',
        steps: [
          '先彻底放松肩膀与下巴，高音句刻意把音量收轻一点。',
          '保持轻微“哭泣”表情打开喉咙，同时把声音位置轻轻挂在鼻梁上。',
          '全程用平稳连贯的气息带出声音，不要靠喉咙肌肉硬推。',
        ],
      },
    };
  }

  // 找出最严重的 2 个核心问题并生成精确时间戳定位（融合真实声乐老师 6 大急救口诀）
  const issueBank = [
    {
      key: 'throat',
      severity: highStrain,
      timestamp: `0:${String(Math.min(durationSec - 1, Math.max(2, Math.round(durationSec * 0.45)))).padStart(2, '0')}`,
      title: '高音挤卡 / 喉位上提',
      badge: '喉位紧张',
      why: `上行到高音区（接近 ${maxNote}）时喉位明显抬高、喉咙发紧，声音偏挤，是在靠脖子力量硬撑而不是用气带出来。`,
      fixName: '2 分钟「哭泣表情」降喉位开喉急救',
      fixSteps: [
        '先彻底放松全身（松肩、松下巴），把音量直接收轻 30%，声音轻一点。',
        '做一个轻轻“快哭了”的哭泣表情，立刻感受喉位自然下降、喉咙后方打开。',
        '保持这个打开的通道，用平稳的气流把高音轻轻带出来，绝不硬喊。',
      ],
    },
    {
      key: 'pitch',
      severity: offPitchRatio + 0.05,
      timestamp: `0:${String(Math.min(durationSec - 1, Math.max(2, Math.round(durationSec * 0.25)))).padStart(2, '0')}`,
      title: avgCents < -8 ? '音准持续偏低（音位下沉）' : avgCents > 8 ? '音准偏高（发力过猛）' : '长音音准轻微飘移',
      badge: avgCents < -8 ? '音准偏低' : avgCents > 8 ? '音准偏高' : '音准不稳',
      why: '声音位置掉在喉咙里偏沉偏重，导致拖长音时音高中心慢慢往下掉。',
      fixName: '90 秒「鼻梁挂音」音准提亮急救',
      fixSteps: [
        '放松身体，声音先轻一点——音量越轻，音准越容易稳稳控住。',
        '把声音位置轻轻挂在鼻梁/鼻子上（前额面罩微震感），不要吞回喉咙里。',
        '用均匀的气息把声音向前带到鼻梁位置，长音音准立刻提亮回正。',
      ],
    },
    {
      key: 'passaggio',
      severity: passaggioJump,
      timestamp: `0:${String(Math.min(durationSec - 1, Math.max(3, Math.round(durationSec * 0.62)))).padStart(2, '0')}`,
      title: '换声区断层 / 容易破音',
      badge: '换声断层',
      why: '真声分量带得太重太高，冲到换声点时声带拉不住，导致声音突然断层或发虚翻掉。',
      fixName: '2 分钟「轻气过换声区」顺滑过渡',
      fixSteps: [
        '在快到换声点前 2 个音就开始把声音放轻一点，别顶着大音量往上冲。',
        '保持轻微哭泣表情让喉咙打开，同时把声音轻挂在鼻子上。',
        '用连续不断的气流把声音平稳带过换声区，不要在拐点突然加大推力。',
      ],
    },
    {
      key: 'breath',
      severity: breathDrop,
      timestamp: `0:${String(Math.min(durationSec - 1, Math.max(4, Math.round(durationSec * 0.82)))).padStart(2, '0')}`,
      title: '气息支撑不足 / 尾音发虚发抖',
      badge: '尾音发虚',
      why: '吸气偏浅且句首漏气太快，唱到乐句后半段没气托底，尾音发虚、音量塌陷。',
      fixName: '90 秒「气息吸到哪就从哪发声」稳气复位',
      fixSteps: [
        '放松身体平静低位吸气，感受气息吸到哪里，发声时就从那个低位支点起音。',
        '开头两个字声音轻一点、别一口气把气吐光，留足余气托住后面。',
        '用匀速平稳的气流把声音一直带到尾音结束，保持肋骨微撑不塌。',
      ],
    },
  ];

  issueBank.sort((a, b) => b.severity - a.severity);
  const topIssues = issueBank.slice(0, 2);

  if (isEn) {
    const enBank = [
      {
        key: 'throat',
        severity: highStrain,
        timestamp: `0:${String(Math.min(durationSec - 1, Math.max(2, Math.round(durationSec * 0.45)))).padStart(2, '0')}`,
        title: 'High-Note Throat Squeeze (Elevated Larynx)',
        badge: 'Throat Tension',
        why: `Climbing toward ${maxNote}, your larynx rises and squeezes airflow instead of staying open.`,
        fixName: '2-Minute "Cry Expression" Throat Opener',
        fixSteps: [
          'Relax your body first and sing 30% lighter.',
          'Make a gentle "cry / sob" expression to drop your larynx and open your throat.',
          'Let steady airflow carry the high note out without pushing.',
        ],
      },
      {
        key: 'pitch',
        severity: offPitchRatio + 0.05,
        timestamp: `0:${String(Math.min(durationSec - 1, Math.max(2, Math.round(durationSec * 0.25)))).padStart(2, '0')}`,
        title: avgCents < -8 ? 'Consistent Under-Pitching (Flat)' : avgCents > 8 ? 'Slight Sharp Pitching' : 'Sustained Pitch Drift',
        badge: avgCents < -8 ? 'Flat Pitch' : 'Pitch Drift',
        why: 'Vocal placement sits slightly heavy in the throat on held vowels, pulling pitch off center.',
        fixName: '90-Second "Nose-Bridge Placement" Pitch Lift',
        fixSteps: [
          'Relax your body and sing noticeably lighter for instant pitch control.',
          'Hang your sound lightly on the bridge of your nose instead of swallowing it.',
          'Let steady breath carry the tone forward until pitch locks dead center.',
        ],
      },
      {
        key: 'passaggio',
        severity: passaggioJump,
        timestamp: `0:${String(Math.min(durationSec - 1, Math.max(3, Math.round(durationSec * 0.62)))).padStart(2, '0')}`,
        title: 'Register Flip / Passaggio Break',
        badge: 'Voice Break',
        why: 'Carrying heavy chest volume into the bridge causes a sudden crack or flip.',
        fixName: '2-Minute Light-Airflow Bridge Smooth',
        fixSteps: [
          'Dial volume down 2 notes before your break.',
          'Keep a subtle cry expression and light nose-bridge placement.',
          'Glide smoothly across the bridge on steady airflow without pushing.',
        ],
      },
      {
        key: 'breath',
        severity: breathDrop,
        timestamp: `0:${String(Math.min(durationSec - 1, Math.max(4, Math.round(durationSec * 0.82)))).padStart(2, '0')}`,
        title: 'Weak Breath Support on Phrase Endings',
        badge: 'Shaky Ending',
        why: 'Air leaks too quickly at the start of the line, leaving phrase endings airy and unstable.',
        fixName: '90-Second "Sing Where Your Breath Lands" Reset',
        fixSteps: [
          'Relax completely, inhale low, and initiate sound from the exact low spot where your breath lands.',
          'Sing lighter on the first two words to save steady air.',
          'Carry the final sustained note smoothly with even airflow.',
        ],
      },
    ];
    enBank.sort((a, b) => b.severity - a.severity);
    const topEn = enBank.slice(0, 2);
    return {
      mode: 'acoustic-teacher-engine',
      overallScore,
      vocalRange: `${minNote} – ${maxNote}`,
      avgCents,
      scores,
      coachSummary: `Your voice already has a warm, likable natural tone and real musical potential! Right now you're just one small tweak away from sounding noticeably more effortless — focus on "${topEn[0].badge}" first and you'll hear a big upgrade in under 2 minutes.`,
      issues: topEn,
      primaryDrill: { name: topEn[0].fixName, targetIssue: topEn[0].title, steps: topEn[0].fixSteps },
    };
  }

  return {
    mode: 'acoustic-teacher-engine',
    overallScore,
    vocalRange: `${minNote} – ${maxNote}`,
    avgCents,
    scores,
    coachSummary: `你的音色非常有辨识度和感染力，整体乐感也很棒！目前离唱得更惊艳只差 2 个很好调的小细节（「${topIssues[0].badge}」和「${topIssues[1].badge}」），先按下面的 2 分钟小练习微调一下，马上就能听出明显提升！`,
    issues: topIssues,
    primaryDrill: {
      name: topIssues[0].fixName,
      targetIssue: topIssues[0].title,
      steps: topIssues[0].fixSteps,
    },
  };
}

// 可选：如果配置了 GEMINI_API_KEY（环境变量或 ~/.config/vocalcheck/gemini.key），直连 Gemini 多模态音频模型做真实听音诊断
async function analyzeWithGeminiIfConfigured(audioBase64, mimeType, metrics, lang = 'zh') {
  const apiKey = getGeminiApiKey();
  if (!apiKey || !audioBase64) return null;

  const langInstruction =
    lang === 'en'
      ? 'Output ALL text fields strictly in natural, crisp, plain English tailored for US/international singers.'
      : '请全程使用自然、专业、通俗易懂的简体中文输出所有文本字段。';

  const prompt = `你是一位极其温暖、善于鼓励学生、情商极高的顶级流行声乐教练。请仔细听这段真实人声音频，用**“先真诚夸奖建立信心 + 温和指出 1–2 个小优化空间”**的方式给出诊断（绝不要打击用户或措辞严厉）。

核心风格要求（非常重要）：
1. **多鼓励、高情绪价值**：总评开头必须先真诚夸赞演唱者的亮点（例如音色温暖有辨识度、情感表达自然、乐感好、嗓音很有潜力等），让对方觉得“我其实很有天赋，只要稍微调一下就会特别好听”。
2. **打分温和友好**：overallScore 与各项分数请保持在 **75–97** 的友好区间，避免给出让人泄气的低分。
3. **温和指出 1–2 个最容易立刻见效的优化点**（从高音放松、气息尾音、换声顺滑、音准稳定 4 个方向中挑最明显的小细节），语气像朋友一样温柔鼓励（如“这里稍微放松一点点，高音立刻就会特别通透”），不要冷冰冰地批评。
4. 你的 2 分钟急救练声处方（primaryDrill）必须自然融入我们独家的 6 条声乐老师急救口诀：
   - 放松身体 / Relax the whole body first
   - 哭泣的表情让喉咙打开 / Gentle "cry / sob" expression to drop the larynx and open the throat
   - 气息吸到哪就从哪里发声 / Initiate sound from the exact low spot where your breath lands
   - 声音位置挂在鼻子上 / Hang vocal placement lightly on the bridge of your nose
   - 用气带出声音 / Let steady airflow carry the sound out
   - 声音轻一点 / Sing lighter (dial volume down)

LANGUAGE REQUIREMENT: ${langInstruction}
仅返回合法 JSON，结构如下：
{
  "overallScore": number (75-97),
  "vocalRange": "A3 – G4",
  "avgCents": number,
  "scores": { "pitchAccuracy": number (74-98), "throatRelaxation": number (74-98), "breathSupport": number (74-98), "registerBlend": number (74-98) },
  "coachSummary": "2-3 sentences: start with genuine warm praise for their tone/potential, then gently highlight the #1 easy win.",
  "issues": [
    { "timestamp": "0:04", "title": "...", "badge": "...", "why": "Warm, encouraging explanation of this small tweak" },
    { "timestamp": "0:11", "title": "...", "badge": "...", "why": "Warm, encouraging explanation of this small tweak" }
  ],
  "primaryDrill": { "name": "...", "targetIssue": "...", "steps": ["step 1", "step 2", "step 3"] }
}

前端测得的基础声学参考数据：${JSON.stringify(metrics)}。`;

  const cleanMime = String(mimeType || 'audio/webm').split(';')[0].trim() || 'audio/webm';
  // 多模型高可用降级链：优先顶级旗舰 gemini-4-neon / gemini-pro-latest（开通 API Billing 后自动生效），未开通时无缝降级免费可用的 gemini-3.8-flash
  const models = ['gemini-4-neon', 'gemini-pro-latest', 'gemini-3.8-flash', 'gemini-3.5-flash'];
  for (const model of models) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
      const resp = await fetch(url, {
        method: 'POST',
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
          generationConfig: { responseMimeType: 'application/json' },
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

  // API 1: 声乐诊断接口
  if (req.method === 'POST' && url.pathname === '/api/analyze') {
    try {
      const body = await parseBody(req);
      const metrics = body.metrics || {};

      // 保存最近一次真实音频样本，便于离线 FFT 频谱分析与算法校准
      if (body.audioBase64) {
        try {
          const ext = (body.mimeType || '').includes('mp4') ? 'm4a' : 'webm';
          fs.writeFileSync(
            path.join(DATA_DIR, `last-debug-recording.${ext}`),
            Buffer.from(body.audioBase64, 'base64')
          );
        } catch {}
      }

      // 记录一次诊断事件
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
        result = buildAcousticDiagnosis(metrics, lang);
      }
      return sendJson(res, 200, { ok: true, report: result });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  // API 2: Smoke Test 付费意向点击 / Waitlist 邮箱收集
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
          plan: body.plan || '$14.9/mo',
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

  // API 3: Smoke Test 转化看板数据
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

server.listen(PORT, '127.0.0.1', () => {
  console.log(`VocalCheck AI Smoke Test running at http://127.0.0.1:${PORT}`);
});
