import test from 'node:test';
import assert from 'node:assert/strict';
import { animateCollection } from '../js/collection.js';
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

test('collection transfers exactly one point per step, including after a delayed frame', async () => {
  const clock = frames(), values = [];
  const done = animateCollection({ amount: 3, credits: 960,
    onStep: value => values.push(value), ...clock });
  clock.tick(0); clock.tick(16); assert.equal(values.length, 1);
  clock.tick(32); clock.tick(10000); clock.tick(10032);
  await done;
  assert.deepEqual(values, [
    { bonus: 3, credits: 960 }, { bonus: 2, credits: 961 },
    { bonus: 1, credits: 962 }, { bonus: 0, credits: 963 },
  ]);
  assert.equal(clock.size(), 0);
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
