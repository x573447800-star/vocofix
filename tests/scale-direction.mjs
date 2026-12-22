import assert from 'node:assert/strict';
import { stepScaleCursor } from '../public/piano-keyboard.js';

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
