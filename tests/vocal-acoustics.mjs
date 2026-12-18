// 5 维声乐物理显微镜对照实证测试（健康明亮混声 vs 漏气虚弱 vs 提喉挤卡 vs 换声断层翻假声 vs 闷暗后置共鸣）
import assert from 'node:assert/strict';
import { detectPitchYIN } from '../public/yin-pitch.js';
import { measureTake, scanRecording, buildLocalCoachReport } from '../public/coach-engine.js';
import { extractFormantsLPC } from '../public/vocal-acoustics.js';

const SR = 48000;

// 谐波 + 共振峰滤波 + 气声噪声 + 抖动可控合成器（用双二阶共振峰滤波器模拟真实声道 F1/F2/F3）
function synthVoice(segs) {
  const totalLen = Math.floor(segs.reduce((a, b) => a + b.dur, 0) * SR);
  const out = new Float32Array(totalLen);
  let cur = 0;
  let ph = 0;
  let seed = 20261218;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;

  for (const seg of segs) {
    const n = Math.floor(seg.dur * SR);
    for (let i = 0; i < n && cur + i < totalLen; i++) {
      const t = i / SR;
      const prog = i / Math.max(1, n - 1);
      const baseHz = 440 * 2 ** ((seg.midi + (seg.drift || 0) * prog - 69) / 12);
      const vib = seg.vib ? Math.sin(2 * Math.PI * (seg.vibHz || 5.6) * t) * seg.vib : 0;
      const jitter = seg.jitter ? rnd() * seg.jitter : 0;
      const instHz = baseHz * (1 + vib + jitter);
      ph += (2 * Math.PI * instHz) / SR;

      const env = Math.min(1, t / 0.03) * Math.min(1, (seg.dur - t) / 0.05) * (1 - (seg.drop || 0) * prog);
      let s = 0;

      // 构造不同声乐状态的真实谐波频谱分布
      if (seg.mode === 'healthy_mix') {
        // 健康高位置明亮混声：扎实基频 + 适度二次谐波 + 聚焦在 2.8–3.1kHz 的歌手共振峰金属芯，3.8kHz+ 干净滚降
        s =
          Math.sin(ph) * 0.52 +
          Math.sin(ph * 2) * 0.36 +
          Math.sin(ph * 3) * 0.16 +
          Math.sin(ph * 4) * 0.08;
        const sfHarm = Math.max(5, Math.round(2950 / baseHz));
        s += Math.sin(ph * sfHarm) * 0.22 + Math.sin(ph * (sfHarm + 1)) * 0.14;
      } else if (seg.mode === 'breathy') {
        // 漏气气声：H1 极强、H2 极弱（高 H1-H2）+ 大量高频气声噪声
        s = Math.sin(ph) * 0.68 + Math.sin(ph * 2) * 0.09 + rnd() * (seg.noise ?? 0.36);
      } else if (seg.mode === 'strained') {
        // 提喉挤卡白喊：基频被强二次与 2.4–5.2kHz 宽带毛刺谐波压过 + 声带不规则微抖动
        s =
          Math.sin(ph) * 0.20 +
          Math.sin(ph * 2) * 0.42 +
          Math.sin(ph * 3) * 0.26;
        for (let h = 5; h <= 14; h++) {
          if (baseHz * h <= 5400) s += Math.sin(ph * h) * 0.18;
        }
        s += rnd() * 0.06;
      } else if (seg.mode === 'dark_muffled') {
        // 闷暗后置/压喉：极强低频基频、几乎无 2.5–3.4kHz 高频芯
        s = Math.sin(ph) * 0.78 + Math.sin(ph * 2) * 0.14;
      } else if (seg.mode === 'chest_heavy') {
        // 厚重胸声真声：H2 强于 H1（低 H1-H2），能量饱满
        s = Math.sin(ph) * 0.35 + Math.sin(ph * 2) * 0.50 + Math.sin(ph * 3) * 0.28 + Math.sin(ph * 4) * 0.14;
      } else if (seg.mode === 'falsetto_thin') {
        // 突然翻薄的假声：H1 远高于 H2（高 H1-H2）+ 轻微气声 + 音量略降
        s = (Math.sin(ph) * 0.42 + Math.sin(ph * 2) * 0.06 + rnd() * 0.14) * 0.55;
      } else {
        s = Math.sin(ph) * 0.6 + Math.sin(ph * 2) * 0.25;
      }

      out[cur + i] = s * env * 0.42;
    }
    cur += n;
  }
  return out;
}

function analyzeClip(pcm) {
  const frames = scanRecording(
    { length: pcm.length, numberOfChannels: 1, sampleRate: SR, getChannelData: () => pcm },
    detectPitchYIN
  );
  const take = measureTake(frames, pcm.length / SR, 'mic');
  return buildLocalCoachReport(take, 'zh');
}

// 0. 验证 LPC 共振峰提取器可准确识别双共振峰合成信号（误差 <= 120 Hz）
{
  const sr = 16000;
  const x = new Float32Array(1024);
  // 构造以 650Hz (F1) 和 1750Hz (F2) 为中心的衰减正弦脉冲串
  for (let i = 0; i < x.length; i++) {
    const t = (i % 100) / sr;
    const env = Math.exp(-t * 180);
    x[i] = env * (Math.sin(2 * Math.PI * 650 * t) * 0.9 + Math.sin(2 * Math.PI * 1750 * t) * 0.65);
  }
  const f = extractFormantsLPC(x, sr);
  assert.ok(f.f1 && Math.abs(f.f1 - 650) <= 120, `Expected F1 ~650Hz, got ${f.f1}`);
  assert.ok(f.f2 && Math.abs(f.f2 - 1750) <= 160, `Expected F2 ~1750Hz, got ${f.f2}`);
}

// 1. 对照 1：健康高位置明亮混声（含 2.95kHz 歌手共振峰 + 5.6Hz 正常颤音）—— 必须识别为高亮聚焦共鸣且喉位松弛，绝不误判挤卡！
const rHealthy = analyzeClip(
  synthVoice([
    { midi: 60, dur: 1.3, mode: 'healthy_mix', vib: 0.008, vibHz: 5.6 },
    { midi: 64, dur: 1.3, mode: 'healthy_mix', vib: 0.008, vibHz: 5.6 },
    { midi: 67, dur: 1.5, mode: 'healthy_mix', vib: 0.009, vibHz: 5.6 },
  ])
);
console.log('1. Healthy Mix:', {
  res: rHealthy.fiveDim.dimensions.resonance,
  larynx: rHealthy.fiveDim.dimensions.larynx,
  breath: rHealthy.fiveDim.dimensions.breath,
  metrics: rHealthy.fiveDim.metrics,
});
assert.equal(rHealthy.fiveDim.dimensions.larynx.status, 'good', 'Healthy resonant mix must NOT be misflagged as strained larynx');
assert.equal(rHealthy.fiveDim.dimensions.resonance.status, 'good', 'Healthy singer formant must be recognized as good resonance');
assert.equal(rHealthy.fiveDim.dimensions.breath.status, 'good', 'Clean mix must show steady breath');

// 2. 对照 2：漏气虚弱（低 HNR + 高 H1-H2 + 尾音塌陷）
const rBreathy = analyzeClip(
  synthVoice([
    { midi: 60, dur: 1.3, mode: 'breathy', noise: 0.35 },
    { midi: 64, dur: 1.6, mode: 'breathy', noise: 0.42, drop: 0.65, drift: -0.25 },
  ])
);
console.log('2. Breathy:', rBreathy.fiveDim.dimensions.breath, rBreathy.fiveDim.metrics.avgHnrDb);
assert.equal(rBreathy.fiveDim.dimensions.breath.status, 'issue', 'Breathy voice must flag breath issue');
assert.ok(rBreathy.fiveDim.dimensions.breath.score < rHealthy.fiveDim.dimensions.breath.score - 20);

// 3. 对照 3：提喉挤卡白喊（宽带 2.4–5.4kHz 刺耳 + 挤压 H1-H2 + 不规则 Jitter）
const rStrained = analyzeClip(
  synthVoice([
    { midi: 62, dur: 1.2, mode: 'strained', jitter: 0.025 },
    { midi: 69, dur: 1.5, mode: 'strained', jitter: 0.032 },
  ])
);
console.log('3. Strained:', rStrained.fiveDim.dimensions.larynx, rStrained.fiveDim.dimensions.resonance);
assert.equal(rStrained.fiveDim.dimensions.larynx.status, 'issue', 'Broadband strained vocal must flag larynx squeeze');
assert.ok(rStrained.fiveDim.dimensions.larynx.score < rHealthy.fiveDim.dimensions.larynx.score - 25);

// 4. 对照 4：换声断层翻假声（厚胸声 C4/E4 突然在 A4 翻成薄假声 + H1-H2 暴涨 + 音量塌陷）
const rBreak = analyzeClip(
  synthVoice([
    { midi: 60, dur: 1.0, mode: 'chest_heavy' },
    { midi: 64, dur: 1.0, mode: 'chest_heavy' },
    { midi: 69, dur: 1.2, mode: 'falsetto_thin' },
  ])
);
console.log('4. Register Break:', rBreak.fiveDim.dimensions.register, rBreak.fiveDim.registerEvents);
assert.ok(['issue', 'warn'].includes(rBreak.fiveDim.dimensions.register.status), 'Chest-to-falsetto flip must flag register break');
assert.ok(rBreak.fiveDim.registerEvents.length >= 1, 'Must capture concrete register break timestamp');

// 5. 对照 5：闷暗后置共鸣（低频基频堆叠、缺乏 2.5–3.4kHz 芯）
const rDark = analyzeClip(
  synthVoice([
    { midi: 57, dur: 1.4, mode: 'dark_muffled' },
    { midi: 60, dur: 1.4, mode: 'dark_muffled' },
  ])
);
console.log('5. Dark Muffled:', rDark.fiveDim.dimensions.resonance);
assert.equal(rDark.fiveDim.dimensions.resonance.status, 'warn', 'Muffled dark voice must flag back/dark resonance');

console.log('PASS: 5D Vocal Acoustics (LPC Formants, Singer Formant Disambiguation, Breathy HNR/H1-H2, Larynx Strain, Register Break & Dark Resonance)');
