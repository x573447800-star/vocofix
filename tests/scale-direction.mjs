import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  stepScaleCursor,
  computeDrillKeyboardBase,
  shiftScalePosition,
  readScalePrefs,
  SCALE_PREFS_KEY,
  SCALE_BPM_MAX,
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
// v158：练声曲设置记忆（速度 100 重启后仍是 100）与损坏值保护
{
  const store = (obj) => ({ getItem: (k) => (k === SCALE_PREFS_KEY ? (typeof obj === 'string' ? obj : JSON.stringify(obj)) : null) });
  assert.deepEqual(readScalePrefs(store({ bpm: 100, start: 67, end: 76, exIdx: 3, sustain: false }), 4),
    { bpm: 100, start: 67, end: 76, exIdx: 3, sustain: false });
  assert.deepEqual(readScalePrefs(store({ bpm: 999, start: 10, end: 'x', exIdx: 9, sustain: 'yes' }), 4),
    { bpm: null, start: null, end: null, exIdx: null, sustain: null });
  assert.equal(readScalePrefs(store('{broken'), 4).bpm, null);
  // v161：速度上限 360
  assert.equal(SCALE_BPM_MAX, 360);
  assert.equal(readScalePrefs(store({ bpm: 360 }), 4).bpm, 360);
  assert.equal(readScalePrefs(store({ bpm: 365 }), 4).bpm, null);
  {
    const c = { rootMidi: 60, dir: 1, phase: 'notes', stepIdx: 0, nextTime: 0 };
    const e1 = stepScaleCursor(c, [0, 2, 4], 60, 62, 360, true, 0.5, 'up');
    const e2 = stepScaleCursor(c, [0, 2, 4], 60, 62, 360, true, 0.5, 'up');
    assert.ok(Math.abs((e2.time - e1.time) - 60 / 360) < 1e-9, "360 BPM must not be clamped");
  }
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /id="vocalScaleBpm" type="range" min="60" max="360"/);
  // 360 BPM 时音符时值收紧，不再拖成 0.36s 长尾；95 BPM 时值保持不变
  {
    const fast = { rootMidi: 60, dir: 1, phase: 'notes', stepIdx: 0, nextTime: 0 };
    const f = stepScaleCursor(fast, [0], 60, 60, 360, true, 0.5, 'up');
    assert.ok(f.hold <= (60 / 360) * 1.6 + 1e-9, `360 BPM sustain hold ${f.hold} too long`);
    const norm = { rootMidi: 60, dir: 1, phase: 'notes', stepIdx: 0, nextTime: 0 };
    const n = stepScaleCursor(norm, [0], 60, 60, 95, true, 0.5, 'up');
    assert.ok(Math.abs(n.hold - (60 / 95) * 1.18) < 1e-9, '95 BPM hold must be unchanged');
  }
  assert.equal(readScalePrefs(null, 4).bpm, null);
  const kb = readFileSync(new URL('../public/piano-keyboard.js', import.meta.url), 'utf8');
  assert.ok(kb.includes("bpmInput?.addEventListener('change', saveScalePrefs)"), 'BPM change must be persisted');
  assert.ok(!/\n  prepareGrand\(\);\n/.test(kb), 'Piano bank must not decode synchronously at startup');
  assert.ok(kb.includes('requestIdleCallback(kickGrand'), 'Piano bank must load when idle');
}
// v168：组间仍按 BPM 缩放，每次和弦后的吸气间隔额外增加固定 0.5 秒。
{
  const gapOf = (bpm) => {
    const c = { rootMidi: 60, dir: 1, phase: 'chord', stepIdx: 0, nextTime: 0 };
    const pat = [0, 2, 4];
    let lastFirstGroupNote = null, firstNextGroupNote = null;
    for (let i = 0; i < 50; i++) {
      const e = stepScaleCursor(c, pat, 60, 61, bpm, true, 1, 'up');
      if (e.kind === 'note' && e.rootMidi === 60 && e.stepIdx === pat.length - 1) lastFirstGroupNote = e.time;
      if (e.kind === 'note' && e.rootMidi === 61 && e.stepIdx === 0) { firstNextGroupNote = e.time; break; }
    }
    return firstNextGroupNote - lastFirstGroupNote;
  };
  const g100 = gapOf(100), g200 = gapOf(200);
  assert.ok(Math.abs((g100 - 0.5) - 2 * (g200 - 0.5)) < 1e-9, `gap must scale with tempo: 100BPM=${g100}s, 200BPM=${g200}s`);
  assert.ok(Math.abs(g100 - (4 * 60 / 100 + 0.5)) < 1e-9, '100 BPM: last note to next group = 4 beats plus 0.5s');
  console.log(`v168 group gap: 100 BPM ${g100.toFixed(2)}s, 200 BPM ${g200.toFixed(2)}s`);
}
console.log('PASS: v157 6-bug regression suite (no fake pause, natural tail, mobile sustain, zero CLS, 12th range, round-trip shift, clean sw)');

// 每次和弦后的吸气均增加 0.5 秒，高低速度和三种方向都覆盖；音符相邻起音间隔仍为一拍。
for (const bpm of [60,100,200,360]) for (const direction of ['up','down','updown']) {
  const cursor = {rootMidi:direction==='down'?62:60,dir:direction==='down'?-1:1,phase:'chord',stepIdx:0,nextTime:0};
  let count=0,inhale=null,prev=null;
  for(let i=0;i<100;i++){
    const e=stepScaleCursor(cursor,[0,2,4],60,62,bpm,true,1,direction);
    if(e.kind==='inhale'){count++;inhale=e;assert.ok(Math.abs(e.duration-(60/bpm+0.5))<1e-9)}
    if(e.kind==='note'&&e.stepIdx===0)assert.ok(Math.abs(e.time-inhale.time-inhale.duration)<1e-9);
    if(e.kind==='note'&&e.stepIdx>0)assert.ok(Math.abs(e.time-prev.time-60/bpm)<1e-9);
    prev=e;
    if(e.kind==='finish')break;
  }
  assert.equal(count,direction==='updown'?5:3);
}
console.log('v168: every inhale adds exactly 0.5s; all note spacings and scale directions unchanged');

// v172：移除曲型与起终调之间的数字谱条，保留所有选择控件。
{
  const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
  const kb=readFileSync(new URL('../public/piano-keyboard.js',import.meta.url),'utf8');
  assert.ok(!html.includes('id="drillScoreBar"'));
  for(const id of ['drillPatternTabs','vocalScaleStartKey','vocalScaleEndKey','vocalScaleBpm','pianoScaleBtn','pianoKeysContainer'])
    assert.ok(html.includes('id="'+id+'"'),id+' retained');
  assert.ok(kb.includes('if (!drillScoreBar) return;'),'missing score bar safe');
}

// v175：实际页面固定往返，旧版单向偏好不再读取；四按钮同一行，键盘置顶。
{
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 const kb=readFileSync(new URL('../public/piano-keyboard.js',import.meta.url),'utf8');
 assert.ok(!html.includes('class="scale-dir-row"')&&!html.includes('data-dir="up"'));
 assert.ok(kb.includes("const scaleDir = 'updown'")&&!kb.includes('vc_scale_dir'));
 assert.ok(html.indexOf('id="pianoKeysContainer"')<html.indexOf('id="drillPatternTabs"'));
 assert.match(html,/id="drillPatternTabs" class="grid grid-cols-4/);
}
