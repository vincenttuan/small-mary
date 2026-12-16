import test from 'node:test';
import assert from 'node:assert/strict';
import { BOARD, SYMBOLS, initialState as freshAccount, restoreState, totalBet, totalStake, setBet, placeBet, unpaidBet, clearBets, repeatBets,
  startSpin, settleSpin, collect, guess, guessMultiplier, updateRescue, randomInt } from '../js/core.js';
// Existing payout fixtures model an account with a previously earned balance.
const initialState = () => ({ ...freshAccount(), credits: 1000 });
test('new accounts start with exactly 500 credits', () => {
  assert.equal(freshAccount().credits, 500);
});
const spinning = (index = 3, amount = 10) => {
  const s = initialState(); setBet(s, 0, amount); startSpin(s, () => index, 'round-1'); return s;
};
const wonState = () => { const s = spinning(); settleSpin(s, 'round-1', 0); return s; };

test('board has 24 cells, eight symbols and two free-spin cells', () => {
  assert.equal(BOARD.length, 24); assert.equal(SYMBOLS.length, 8);
  assert.equal(BOARD.filter(s => s.id === 'again').length, 2);
});
test('each press immediately deducts five credits and Spin does not charge twice', () => {
  const s = initialState();
  for (let i = 0; i < 3; i++) {
    placeBet(s, i); assert.equal(s.credits, 1000 - 5 * (i + 1));
    assert.equal(s.bets[i], 1);
  }
  assert.equal(totalBet(s), 3); assert.equal(totalStake(s), 15); assert.equal(s.reservedBet, 15); assert.equal(unpaidBet(s), 0);
  startSpin(s, () => 3, 'id'); assert.equal(s.credits, 985);
  assert.throws(() => startSpin(s, () => 3, 'id2')); assert.equal(s.credits, 985);
  assert.throws(() => setBet(s, 0, 1));
});

test('prepaid bets survive reload and can use the last five credits without rescue', () => {
  let s = initialState(); s.credits = 5; placeBet(s, 0);
  assert.equal(s.credits, 0); assert.equal(updateRescue(s, 0), false); assert.equal(s.rescueAt, null);
  s = restoreState(JSON.stringify(s)); assert.equal(s.reservedBet, 5);
  startSpin(s, () => 0, 'last-five'); assert.equal(s.credits, 0); assert.equal(s.reservedBet, 0);
});

test('two apple presses cost ten credits and pay ten points on either apple size', () => {
  for (const index of [2, 10]) {
    let s = initialState(); placeBet(s, 7); placeBet(s, 7);
    assert.equal(s.bets[7], 2); assert.equal(s.credits, 990); assert.equal(totalStake(s), 10);
    s = restoreState(JSON.stringify(s)); startSpin(s, () => index, 'two-apples');
    assert.equal(s.credits, 990);
    const result = settleSpin(s, 'two-apples', 0); assert.equal(result.win, 10);
    collect(s); assert.equal(s.credits, 1000); assert.equal(totalBet(s), 0);
  }
});

test('old amount-based unstarted bets are refunded once during migration', () => {
  const old = initialState(); old.version = 1; old.bets[7] = 10;
  old.previousBets[7] = 10; old.reservedBet = 10; old.credits = 990;
  const s = restoreState(JSON.stringify(old));
  assert.equal(s.version, 2); assert.equal(s.credits, 1000); assert.equal(totalBet(s), 0);
  assert.equal(s.reservedBet, 0); assert.equal(s.previousBets[7], 2);
  assert.equal(restoreState(JSON.stringify(s)).credits, 1000);
});

test('clear refunds only prepaid unused stakes and repeating stakes never double charges', () => {
  const s = initialState(); placeBet(s, 0); placeBet(s, 1);
  clearBets(s); assert.equal(s.credits, 1000); assert.equal(s.reservedBet, 0);
  clearBets(s); assert.equal(s.credits, 1000);
  s.previousBets[0] = 10; repeatBets(s); assert.equal(s.credits, 950);
  repeatBets(s); assert.equal(s.credits, 950);
  startSpin(s, () => 0, 'repeat'); assert.equal(s.credits, 950);
  settleSpin(s, 'repeat', 0); clearBets(s); assert.equal(s.credits, 950);
});

test('insufficient credits and a full item reject a press without deducting money', () => {
  const s = initialState(); s.credits = 4;
  assert.throws(() => placeBet(s, 0)); assert.equal(s.credits, 4); assert.equal(totalBet(s), 0);
  s.credits = 1000; s.bets[0] = 99;
  assert.throws(() => placeBet(s, 0)); assert.equal(s.credits, 1000); assert.equal(s.reservedBet, 0);
});
test('bet limits, insufficient credits, clear and rebet', () => {
  const s = initialState(); assert.throws(() => setBet(s, 0, 100));
  s.credits = 5; setBet(s, 0, 1); assert.throws(() => setBet(s, 1, 1));
  assert.throws(() => setBet(s, 0, -2)); clearBets(s); assert.equal(totalBet(s), 0);
  assert.throws(() => startSpin(s)); s.previousBets[1] = 6;
  assert.throws(() => repeatBets(s)); s.credits = 30; repeatBets(s); assert.equal(totalBet(s), 6);
});
test('every board symbol pays only the matching bet and correct multiplier', () => {
  for (let index = 0; index < BOARD.length; index++) {
    const cell = BOARD[index]; if (cell.id === 'again') continue;
    const s = initialState(); s.bets.fill(1);
    startSpin(s, () => index, 'payout');
    const result = settleSpin(s, 'payout', 0);
    const bigPayouts = { bar: 100, seven: 40, star: 30, watermelon: 20, bell: 20, mango: 15, orange: 10, apple: 5 };
    const smallPayouts = { bar: 50, seven: 20, star: 15, watermelon: 10, bell: 10, mango: 10, orange: 5, apple: 5 };
    const expected = cell.small ? smallPayouts[cell.id] : bigPayouts[cell.id];
    assert.equal(result.win, expected); assert.equal(s.credits, 960);
    collect(s); assert.equal(s.credits, 960 + expected);
  }
});
test('all five apples match the artwork and pay five points per bet', () => {
  const applePositions = BOARD.map((cell, index) => ({ ...cell, index })).filter(cell => cell.id === 'apple');
  assert.deepEqual(applePositions.filter(cell => cell.small).map(cell => cell.index), [2, 8, 14]);
  assert.deepEqual(applePositions.filter(cell => !cell.small).map(cell => cell.index), [10, 22]);
  for (const cell of applePositions) {
    const s = initialState(); s.bets[7] = 10;
    startSpin(s, () => cell.index, 'apple-test');
    const result = settleSpin(s, 'apple-test', 0);
    assert.equal(result.win, 50);
    assert.equal(result.label, cell.small ? '小蘋果 ×5' : '蘋果 ×5');
  }
});
test('small BAR pays fifty points per press after free spins without charging again', () => {
  const s = spinning(9, 10);
  settleSpin(s, 'round-1', 0, () => 4);
  assert.equal(s.credits, 950); assert.equal(totalBet(s), 10);
  const result = settleSpin(s, 'round-1', 1);
  assert.equal(result.win, 500); assert.equal(result.label, '小BAR ×50');
  assert.equal(totalBet(s), 10);
  collect(s); assert.equal(s.credits, 1450);
});
test('every small cell pays half the price rounded up to a multiple of five without refunding other bets', () => {
  for (let index = 0; index < BOARD.length; index++) {
    const cell = BOARD[index]; if (!cell.small) continue;
    const symbolIndex = SYMBOLS.findIndex(symbol => symbol.id === cell.id);
    for (const presses of [1, 2, 3, 99]) {
      let s = initialState();
      setBet(s, symbolIndex, presses);
      placeBet(s, (symbolIndex + 1) % 8);
      const paid = (presses + 1) * 5;
      assert.equal(s.credits, 1000 - paid);
      startSpin(s, () => index, 'small-payout');
      s = restoreState(JSON.stringify(s));
      const result = settleSpin(s, 'small-payout', 0);
      const expected = Math.ceil(SYMBOLS[symbolIndex].multiplier / 10) * 5;
      assert.equal(result.win, presses * expected, `cell ${index}, presses ${presses}`);
      assert.ok(Number.isInteger(result.win));
      collect(s);
      assert.equal(s.credits, 1000 - paid + presses * expected, 'only matching stakes return through the payout');
      assert.equal(totalBet(s), 0);
    }
  }
});
test('collect is idempotent by rejecting a second collection', () => {
  const s = wonState(); assert.equal(s.bonus, 1000); assert.equal(s.credits, 950);
  collect(s); assert.equal(s.credits, 1950); assert.equal(s.bonus, 0);
  assert.throws(() => collect(s)); assert.equal(s.credits, 1950);
});
test('unselected target has no payout and can start another round', () => {
  const s = spinning(0); const result = settleSpin(s, 'round-1', 0);
  assert.equal(result.kind, 'miss'); assert.equal(s.bonus, 0);
  assert.equal(totalBet(s), 0); assert.throws(() => startSpin(s));
  placeBet(s, 0); startSpin(s, () => 0, 'next'); assert.equal(s.credits, 945);
});
test('stakes remain during the bonus round and clear after collection for the next round', () => {
  const s = initialState(); s.bets = [1, 2, 3, 4, 5, 6, 7, 8];
  startSpin(s, () => 3, 'clear-round'); settleSpin(s, 'clear-round', 0);
  assert.deepEqual(s.bets, [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(s.previousBets, [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(s.bonus, 100); collect(s);
  const restored = restoreState(JSON.stringify(s));
  assert.deepEqual(restored.bets, Array(8).fill(0));
  assert.throws(() => startSpin(restored));
  placeBet(restored, 0); startSpin(restored, () => 3, 'next-round'); assert.equal(restored.credits, 915);
});
test('free-spin chains preserve stakes and do not charge again', () => {
  const s = spinning(9); const first = settleSpin(s, 'round-1', 0, () => 21);
  assert.equal(first.kind, 'again'); assert.equal(s.credits, 950); assert.equal(s.pending.step, 1);
  assert.equal(totalBet(s), 10);
  assert.equal(settleSpin(s, 'round-1', 0).kind, 'stale');
  settleSpin(s, 'round-1', 1, () => 3); assert.equal(s.credits, 950);
  settleSpin(s, 'round-1', 2); assert.equal(s.bonus, 1000); assert.equal(s.round, 1);
  assert.equal(totalBet(s), 10);
  assert.equal(s.history.length, 1);
});
test('reload restores the original drawn result and prevents duplicate settlement', () => {
  const s = restoreState(JSON.stringify(spinning())); assert.equal(s.pending.index, 3);
  settleSpin(s, 'round-1', 0); assert.equal(s.bonus, 1000);
  const restored = restoreState(JSON.stringify(s));
  assert.equal(settleSpin(restored, 'round-1', 0).kind, 'stale');
  collect(restored); assert.equal(restored.credits, 1950);
});
test('guess boundary digits 0/4 are small; 5/9 are big', () => {
  for (const [number, choice] of [[0, 'small'], [4, 'small'], [5, 'big'], [9, 'big']]) {
    const s = wonState(); const result = guess(s, choice, () => number);
    assert.equal(result.won, true); assert.equal(s.bonus, 2000); assert.equal(s.credits, 950);
  }
});
test('failed guess loses only the pending bonus', () => {
  const s = wonState(); guess(s, 'small', () => 5);
  assert.equal(s.bonus, 0); assert.equal(s.credits, 950); assert.throws(() => guess(s, 'big'));
});
test('central guess number and winning side survive reload and clear on collection', () => {
  let s = wonState(); guess(s, 'big', () => 6);
  s = restoreState(JSON.stringify(s));
  assert.deepEqual(s.lastGuess, { number: 6, choice: 'big', won: true });
  assert.equal(s.bonus, 2000);
  collect(s); assert.equal(s.lastGuess, null);
  repeatBets(s);
  startSpin(s, () => 3, 'next'); assert.equal(s.lastGuess, null);
});
test('legacy saves retain credits and bonus when no guess display was stored', () => {
  const old = wonState(); delete old.lastGuess;
  const restored = restoreState(JSON.stringify(old));
  assert.equal(restored.credits, 950); assert.equal(restored.bonus, 1000);
  assert.equal(restored.lastGuess, null);
});
test('each multiplier applies to the current bonus, persists, and continues multiplying by nine', () => {
  let s = wonState();
  let expectedBonus = s.bonus;
  assert.equal(guessMultiplier(s), 1);
  for (let i = 1; i <= 12; i++) {
    const choice = i % 2 ? 'big' : 'small';
    const result = guess(s, choice, () => choice === 'big' ? 8 : 2);
    assert.equal(result.previousBonus, expectedBonus);
    expectedBonus *= Math.min(i + 1, 9);
    s = restoreState(JSON.stringify(s));
    assert.equal(s.guesses, i); assert.equal(s.bonus, expectedBonus);
    assert.equal(guessMultiplier(s), Math.min(i + 1, 9)); assert.equal(s.guessBase, 1000);
  }
  collect(s); assert.equal(s.credits, 950 + expectedBonus); assert.equal(s.guesses, 0);
  assert.equal(guessMultiplier(s), 1); assert.equal(s.guessBase, 0);
});

test('current bonus grows as 10 to 20 to 60 to 240, without changing retained bets', () => {
  const s = wonState(); s.bonus = s.guessBase = 10;
  const bets = [...s.bets];
  for (const expected of [20, 60, 240]) {
    guess(s, 'big', () => 5); assert.equal(s.bonus, expected);
    assert.deepEqual(s.bets, bets);
  }
});

test('an unsafe multiplication preserves the bonus and still permits collection', () => {
  const s = wonState(); s.bonus = s.guessBase = Math.floor(Number.MAX_SAFE_INTEGER / 2);
  const before = structuredClone(s);
  assert.throws(() => guess(s, 'big', () => 5), /Score/);
  assert.deepEqual(s, before); assert.ok(restoreState(JSON.stringify(s)));
  collect(s); assert.ok(Number.isSafeInteger(s.credits));
});

test('old doubling saves keep their full bonus as the new multiplier base', () => {
  const old = wonState(); delete old.guessBase; old.bonus = 8000; old.guesses = 3;
  const s = restoreState(JSON.stringify(old));
  assert.equal(s.bonus, 8000); assert.equal(s.guessBase, 8000); assert.equal(guessMultiplier(s), 1);
  guess(s, 'big', () => 8); assert.equal(s.bonus, 16000); assert.equal(guessMultiplier(s), 2);
});

test('legacy unpaid bets cannot start without sufficient credits and clear gives no refund', () => {
  const s = initialState(); s.credits = 0; s.bets[0] = 10;
  assert.equal(totalBet(s), 10); assert.throws(() => startSpin(s));
  updateRescue(s, 0); updateRescue(s, 30000);
  assert.equal(totalBet(s), 10); clearBets(s); assert.equal(totalBet(s), 0);
});

test('a loss after more than three guesses still returns to betting', () => {
  const s = wonState();
  for (let i = 0; i < 5; i++) guess(s, 'big', () => 8);
  guess(s, 'small', () => 9);
  assert.equal(s.bonus, 0); assert.equal(s.credits, 950); assert.equal(totalBet(s), 0);
  setBet(s, 0, 1); startSpin(s, () => 3, 'after-guesses');
  assert.equal(s.guesses, 0); assert.equal(s.lastGuess, null);
});
test('exhausted accounts never receive rescue credits, including legacy deadlines', () => {
  let s = freshAccount(); s.credits = 0; s.rescueAt = 31000;
  s = restoreState(JSON.stringify(s)); assert.equal(s.rescueAt, null);
  for (const now of [31000, 32000, 86400000]) {
    assert.equal(updateRescue(s, now), false); assert.equal(s.credits, 0);
    s = restoreState(JSON.stringify(s)); assert.equal(s.credits, 0);
  }
});
test('rescue never grants credits during a spin or before collecting', () => {
  const s = spinning(); s.credits = 0; updateRescue(s, 0); assert.equal(s.rescueAt, null);
  settleSpin(s, 'round-1', 0); updateRescue(s, 40000); assert.equal(s.rescueAt, null);
});
test('malformed saves are rejected without evaluating their content', () => {
  assert.equal(restoreState('{broken'), null);
  for (const mutation of [s => s.credits = -1, s => s.bets = [], s => s.bonus = Infinity,
    s => s.guesses = -1, s => s.guesses = 1.5, s => s.pending = { id: 'x', step: 0, index: 24, bets: Array(8).fill(1) },
    s => s.rescueAt = 'bad']) {
    const s = initialState(); mutation(s); assert.equal(restoreState(s), null);
  }
});
test('history is bounded and random selection stays inside requested ranges', () => {
  const s = initialState(); s.bets[0] = 1;
  for (let i = 0; i < 20; i++) { if (i) repeatBets(s); startSpin(s, () => 0, String(i)); settleSpin(s, String(i), 0); }
  assert.equal(s.history.length, 12); assert.equal(s.history[0].round, 20);
  for (let i = 0; i < 100; i++) { const n = randomInt(24); assert.ok(n >= 0 && n < 24); }
});
