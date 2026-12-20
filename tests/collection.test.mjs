import test from 'node:test';
import assert from 'node:assert/strict';
import { animateCollection, collectionTiming } from '../js/collection.js';
import { initialState, collect, restoreState } from '../js/core.js';

function frames() {
  let next = 0;
  const pending = new Map();
  return {
    requestFrame: fn => { pending.set(++next, fn); return next; },
    cancelFrame: id => pending.delete(id),
    tick: time => {
      const callbacks = [...pending.values()]; pending.clear();
      callbacks.forEach(fn => fn(time));
    },
    size: () => pending.size,
  };
}

test('small collection uses the 7PK minimum duration and individual final points', async () => {
  const clock = frames(), values = [];
  const done = animateCollection({ amount: 3, credits: 960,
    onStep: value => values.push(value), ...clock });
  clock.tick(0); clock.tick(384); assert.equal(values.length, 1);
  clock.tick(416); clock.tick(448); clock.tick(480);
  await done;
  assert.deepEqual(values, [
    { bonus: 3, credits: 960 }, { bonus: 2, credits: 961 },
    { bonus: 1, credits: 962 }, { bonus: 0, credits: 963 },
  ]);
  assert.equal(clock.size(), 0);
});

test('award size selects one through five speeds with bounded duration', () => {
  assert.deepEqual([50, 51, 150, 151, 300, 301, 500, 501, 1000000].map(n => collectionTiming(n).speed), [1,2,2,3,3,4,4,5,5]);
  for (const n of [5, 50, 150, 300, 500, 1000, 1000000000000]) {
    assert.ok(collectionTiming(n).duration <= 3200);
    assert.ok(collectionTiming(n).duration >= 480);
  }
});

test('a delayed frame finishes within the 7PK deadline instead of prolonging collection', async () => {
  const clock = frames(), values = [];
  const done = animateCollection({ amount: 10000, credits: 100, onStep: v => values.push(v), ...clock });
  clock.tick(0); clock.tick(9000); await done;
  assert.deepEqual(values.at(-1), { bonus: 0, credits: 10100 });
  assert.equal(clock.size(), 0);
});

test('large awards finish promptly, preserve every point and end with five one-point steps', async () => {
  for (const amount of [50, 150, 300, 500, 10000, 1000000000000]) {
    const clock = frames(), values = [];
    const done = animateCollection({ amount, credits: 100, onStep: value => values.push(value), ...clock });
    for (let time = 0; time <= 3300 && clock.size(); time += 16) clock.tick(time);
    assert.equal(clock.size(), 0, `award ${amount} must finish within 3.3 seconds`);
    await done;
    assert.deepEqual(values.at(-1), { bonus: 0, credits: amount + 100 });
    assert.deepEqual(values.slice(-6).map(value => value.bonus), [5,4,3,2,1,0]);
    values.forEach((value, i) => {
      assert.equal(value.bonus + value.credits, amount + 100);
      assert.ok(Number.isSafeInteger(value.bonus) && Number.isSafeInteger(value.credits));
      if (i) assert.ok(value.bonus < values[i - 1].bonus);
    });
  }
});

test('interrupted animation preserves the full saved award and cannot collect twice', async () => {
  const state = initialState(); state.bonus = 100;
  const before = state.credits, { amount } = collect(state);
  const saved = JSON.stringify(state);
  const controller = new AbortController(), clock = frames(), values = [];
  const done = animateCollection({ amount, credits: before,
    signal: controller.signal, onStep: value => values.push(value), ...clock });
  clock.tick(0); clock.tick(32); controller.abort(); await done;
  clock.tick(64);
  assert.equal(values.length, 2); assert.equal(clock.size(), 0);
  const restored = restoreState(saved);
  assert.equal(restored.bonus, 0); assert.equal(restored.credits, before + amount);
  assert.throws(() => collect(restored));
});

test('empty or already cancelled collection schedules no animation', async () => {
  for (const amount of [0, 10]) {
    const controller = new AbortController(); controller.abort();
    const clock = frames();
    await animateCollection({ amount, credits: 10, signal: controller.signal,
      onStep: () => {}, ...clock });
    assert.equal(clock.size(), 0);
  }
});
