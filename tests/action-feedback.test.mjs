import test from 'node:test';
import assert from 'node:assert/strict';
import { withImmediateFeedback } from '../js/action-feedback.js';
import { previewSelection, sameBetBalance } from '../js/bet-selection.js';
import { initialState } from '../js/core.js';
import { liveWheel } from '../js/run-timing.js';
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const flush = () => new Promise(resolve => setImmediate(resolve));

test('feedback starts in the input event while slow server confirmation cannot unlock play', async () => {
  const server = deferred(), animation = deferred(), order = [];
  let completed = false, readResult;
  const done = withImmediateFeedback({
    confirm: () => { order.push('request'); return server.promise; },
    animate: ({ result }) => { order.push('animation'); readResult = result; return animation.promise; },
    onWaiting: () => order.push('waiting'),
  }).then(value => { completed = true; return value; });
  assert.deepEqual(order, ['animation']);
  animation.resolve(); await flush();
  assert.equal(completed, false); assert.equal(readResult(), undefined);
  assert.deepEqual(order, ['animation', 'request', 'waiting']);
  server.resolve({ number: 9 }); assert.deepEqual(await done, { number: 9 });
});
test('server rejection aborts the preview without presenting a result', async () => {
  let cancelled = false, shown;
  await assert.rejects(withImmediateFeedback({ confirm: async () => { throw new Error('denied'); },
    animate: ({ signal, result }) => new Promise(resolve => signal.addEventListener('abort', () => { cancelled = true; shown = result(); resolve(); })),
  }), /denied/);
  assert.equal(cancelled, true); assert.equal(shown, undefined);
});
test('early confirmation still waits for the complete sound timeline', async () => {
  const animation = deferred(); let completed = false, readResult;
  const done = withImmediateFeedback({ confirm: async () => 7,
    animate: ({ result }) => { readResult = result; return animation.promise; },
  }).then(() => { completed = true; });
  await flush(); assert.equal(readResult(), 7); assert.equal(completed, false);
  animation.resolve(); await done; assert.equal(completed, true);
});
test('rapid fruit selections preview every click without changing the saved balance', () => {
  const state = initialState(), saved = structuredClone(state);
  let bets = Array(8).fill(0);
  for (let i = 0; i < 50; i++) { bets[i % 8]++; const view = previewSelection(state, bets); assert.equal(view.credits, 500 - 5 * (i + 1)); }
  assert.deepEqual(state, saved);
  assert.equal(previewSelection(state, Array(8).fill(0)).credits, 500);
  assert.throws(() => previewSelection(state, [99, 99, 0, 0, 0, 0, 0, 0]), /不足/);
  assert.equal(sameBetBalance(state, { ...state, sound: false }), true);
  assert.equal(sameBetBalance(state, { ...state, credits: 495 }), false);
});
test('new selections reconcile already reserved stakes without minting a refund', () => {
  const state = initialState(); state.credits = 490; state.reservedBet = 10; state.bets[0] = 2;
  const view = previewSelection(state, [3, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(view.credits, 485); assert.equal(state.credits, 490);
});
test('a late wheel target preserves the current lamp and finishes at the server result', () => {
  for (const arrival of [.1, .5, .9]) {
    const position = liveWheel(4);
    const before = position(arrival, undefined);
    assert.equal(position(arrival, 18), before);
    assert.equal(position(1, 18), 18);
  }
  assert.equal(liveWheel(4)(1, undefined), null);
});
