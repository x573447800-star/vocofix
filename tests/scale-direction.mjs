import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  stepScaleCursor,
  computeDrillKeyboardBase,
  shiftScalePosition,
} from '../public/piano-keyboard.js';

// 验证各方向只完成一轮：起点、顶点、终点不额外重复，最后一个音唱完即结束。
const pattern = [0, 2, 4, 2, 0];
function simulate(direction, from, to, sustainOn) {
  const lo = Math.min(from, to), hi = Math.max(from, to);
  const cursor = { rootMidi: direction === 'down' ? hi : lo, dir: direction === 'down' ? -1 : 1, phase: 'chord', stepIdx: 0, nextTime: 0 };
  const roots = [], notes = [];
  let finish;
  for (let i = 0; i < 500; i++) {
    const evt = stepScaleCursor(cursor, pattern, from, to, 95, sustainOn, 0.5, direction);
    if (evt.kind === 'chord') roots.push(evt.rootMidi);
    if (evt.kind === 'note') notes.push(evt);
    if (evt.kind === 'finish') { finish = evt; break; }
  }
  assert.ok(finish, '必须停止而不是循环');
  assert.equal(cursor.phase, 'done');
  assert.equal(cursor.nextTime, Infinity);
  assert.equal(notes.length, roots.length * pattern.length);
  assert.equal(finish.rootMidi, roots.at(-1));
  assert.ok(Math.abs(finish.time - notes.at(-1).time - notes.at(-1).hold) < 1e-9);
  return roots;
}
for (const sustain of [true, false]) {
  for (const [start, end] of [[60, 63], [63, 60]]) {
    assert.deepEqual(simulate('up', start, end, sustain), [60, 61, 62, 63]);
    assert.deepEqual(simulate('down', start, end, sustain), [63, 62, 61, 60]);
    assert.deepEqual(simulate('updown', start, end, sustain), [60, 61, 62, 63, 62, 61, 60]);
  }
  for (const direction of ['up', 'down', 'updown']) {
    assert.deepEqual(simulate(direction, 60, 60, sustain), [60]);
  }
}
console.log('PASS: three directions, reversed endpoints, equal endpoints, sustain on/off, immediate single-pass stop');

// 回归验证 v157 修复的 6 项真实 Bug：
// 1. 十二度（+19 半音）在 G3(67) 起调时最高音为 D5(86)，25 键起点必须完整包住 [67, 86]
{
  const base12th = computeDrillKeyboardBase(67, 19);
  assert.ok(base12th <= 67 && base12th + 24 >= 86, `12th drill from G3(67) must fit [67..86], got [${base12th}..${base12th + 24}]`);
  assert.equal(computeDrillKeyboardBase(60, 12), 60);
  assert.equal(computeDrillKeyboardBase(53, 7), 48);
}
// 2. 往返模式媒体控制下一曲/上一曲可平滑跨过顶点折返，绝不卡死
{
  assert.deepEqual(shiftScalePosition(63, 1, 1, 60, 63, 'updown'), { rootMidi: 62, dir: -1 });
  assert.deepEqual(shiftScalePosition(62, -1, -1, 60, 63, 'updown'), { rootMidi: 63, dir: 1 });
  assert.deepEqual(shiftScalePosition(60, -1, 1, 60, 63, 'updown'), { rootMidi: 60, dir: -1 });
}
// 3. 验证 HTML 初始 #scalesPanel 带 hidden 消除首屏闪屏、手机端延音单行居中、sw.js 无重复 i18n 缓存、stopAll 不误触发暂停
{
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../public/practice.css', import.meta.url), 'utf8');
  const sw = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
  const kb = readFileSync(new URL('../public/piano-keyboard.js', import.meta.url), 'utf8');
  assert.match(html, /id="scalesPanel"\s+class="hidden\b/, '#scalesPanel must start hidden to prevent first-paint CLS flash');
  assert.ok(css.includes('.free-piano-sustain-btn{grid-column:1/-1;justify-self:center;'), 'Mobile sustain button must span/center on one line');
  assert.equal([...sw.matchAll(/\.\/i18n\.js\?v=\d+/g)].length, 1, 'sw.js must cache only one unified i18n.js version');
  assert.ok(kb.includes('if (isPlaying) stopDrill(false);'), 'stopAll must not put idle scales into fake paused state');
  assert.ok(kb.includes('const finishDrill = () =>'), 'Natural completion must use finishDrill without hard-cutting final tail');
}
console.log('PASS: v157 6-bug regression suite (no fake pause, natural tail, mobile sustain, zero CLS, 12th range, round-trip shift, clean sw)');
