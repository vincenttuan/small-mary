import test from 'node:test';
import assert from 'node:assert/strict';
import { predictHistory, bestSelection } from '../js/prediction.js';
import { initialState, selectBets, totalStake, SYMBOLS } from '../js/core.js';
const record = (label, round) => ({ label, round, win: 0, bet: 50 });

test('frequency combines sizes and includes losses, but not malformed or duplicate results', () => {
  const history = [record('小蘋果 ×5', 6), record('蘋果 ×5', 5), record('小BAR ×50', 4),
    record('BAR ×100', 3), record('橘子 ×10', 2), record('再轉一次', 1), record('BAR ×100', 3), record('<img>', 7)];
  const result = predictHistory(history);
  assert.equal(result.total, 5); assert.deepEqual(result.candidates.map(row => row.id), ['bar', 'apple']);
  const apple = result.rows.find(row => row.id === 'apple');
  assert.deepEqual([apple.count, apple.small, apple.large], [2, 1, 1]);
});

test('frequency uses at most twelve records and never invents a prediction with sparse data', () => {
  assert.equal(predictHistory(null).total, 0);
  assert.equal(predictHistory([record('BAR ×100', 1)]).candidates.length, 0);
  assert.equal(predictHistory(Array.from({ length: 20 }, (_, i) => record('BAR ×100', i + 1))).total, 12);
});

test('fixed fifty-point suggestions cannot overspend or exceed nine per symbol', () => {
  for (const symbol of SYMBOLS) {
    const history = Array.from({ length: 12 }, (_, i) => record(symbol.name + ' ×5', i + 1));
    const bets = bestSelection(history, 50);
    assert.equal(bets.reduce((a, b) => a + b), 10);
    assert.ok(bets.every(n => Number.isInteger(n) && n >= 0 && n <= 9));
    assert.equal(bets[SYMBOLS.indexOf(symbol)], 9);
  }
  for (const credits of [0, 49, -1, NaN, Infinity]) assert.throws(() => bestSelection([], credits), /低於 50/);
  const state = initialState(); state.credits = 50;
  const bets = bestSelection([], state.credits);
  const preview = selectBets(structuredClone(state), bets);
  assert.equal(totalStake(preview), 50); assert.equal(preview.credits, 0);
  assert.equal(state.credits, 50);
  assert.deepEqual(bestSelection([], state.credits), bets);
  assert.deepEqual(bestSelection([], 100000), bets);
});
