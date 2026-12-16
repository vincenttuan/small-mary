import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCommand, validateCommand, identityFromAuth, RUN_MS } from '../server/engine.js';
import { openAccount } from '../js/account-state.js';

const user = { uid: 'tester', email: 'tester@example.com', emailVerified: true, providerData: [{ providerId: 'google.com' }] };
function harness(identity = user) {
  let record = null, now = 10000, seq = 0;
  return {
    get record() { return record; },
    advance(ms) { now += ms; },
    command(action, args = {}) { return { action, args, requestId: `request_${String(++seq).padStart(16, '0')}`, ...(action === 'open' ? {} : { revision: record?.revision }) }; },
    run(command, draw = 0) { const result = applyCommand(record, command, identity, { now, draw, roundId: `server_round_${seq.toString().padStart(16, '0')}` }); record = result.record; return result; },
    act(action, args = {}, draw = 0) { now += 110; return this.run(this.command(action, args), draw); },
  };
}

test('one selected spin atomically debits every click and replays without another charge', () => {
  const h = harness(); h.act('open'); h.advance(110);
  const command = h.command('spinSelection', { bets: [2, 3, 0, 0, 0, 0, 0, 0] });
  h.run(command, 3);
  assert.equal(h.record.game.credits, 475); assert.equal(h.record.game.pending.stakeCost, 25);
  assert.equal(h.record.game.pending.bets[0], 2);
  assert.equal(h.run(command, 15).duplicate, true); assert.equal(h.record.game.credits, 475);
  h.advance(RUN_MS);
  assert.equal(h.act('settle', { id: h.record.game.pending.id, step: 0 }).result.win, 200);
});
test('server settles every small symbol at the new integer price and cannot award twice on replay', () => {
  for (const [symbol, index, points] of [[0,4,50],[1,16,20],[2,20,15],[3,6,10],[4,1,10],[5,18,10],[6,13,5],[7,2,5],[7,8,5],[7,14,5]]) {
    const h = harness(); h.act('open'); h.advance(110);
    const bets = Array(8).fill(0); bets[symbol] = 3;
    const command = h.command('playSelection', { bets });
    assert.equal(h.run(command, index).result.win, 3 * points);
    assert.equal(h.record.game.credits, 485);
    assert.equal(h.run(command, 3).duplicate, true);
    h.advance(RUN_MS);
    assert.equal(h.act('collect').result.amount, 3 * points);
    assert.equal(h.record.game.credits, 485 + 3 * points);
  }
});

test('previously awarded small-symbol bonus remains unchanged after the price update', () => {
  const h = harness(); h.act('open');
  Object.assign(h.record.game, { credits: 490, bonus: 10, guessBase: 10, bets: [2,0,0,0,0,0,0,0],
    history: [{ round: 1, label: '小BAR ×5', win: 10, bet: 10 }] });
  h.act('open');
  assert.equal(h.record.game.bonus, 10);
  assert.equal(h.record.game.history[0].win, 10);
  assert.equal(h.act('collect').result.amount, 10);
  assert.equal(h.record.game.credits, 500);
});

test('selected spins reject overspending, forged counts, zero bets and stale revisions', () => {
  const h = harness(); h.act('open');
  for (const bets of [[99,99,0,0,0,0,0,0], [0,0,0,0,0,0,0,0], [-1,0,0,0,0,0,0,0], [1.5,0,0,0,0,0,0,0], [1], [null,0,0,0,0,0,0,0]]) {
    assert.throws(() => h.act('spinSelection', { bets }, 3));
    assert.equal(h.record.game.credits, 500); assert.equal(h.record.game.pending, null);
  }
  const old = h.command('spinSelection', { bets: [1,0,0,0,0,0,0,0] });
  h.act('sound', { enabled: false }); h.advance(110);
  assert.throws(() => h.run(old, 3), /其他分頁/);
});
test('selected spin replaces legacy reserved bets without charging them twice', () => {
  const h = harness(); h.act('open'); h.act('bet', { index: 0 });
  h.act('spinSelection', { bets: [2,0,0,0,0,0,0,0] }, 3);
  assert.equal(h.record.game.credits, 490); assert.equal(h.record.game.reservedBet, 0);
});

test('resolved play returns authoritative winnings in the same response and blocks early collection', () => {
  const h = harness(); h.act('open'); h.advance(110);
  const command = h.command('playSelection', { bets: [2,0,0,0,0,0,0,0] });
  const result = h.run(command, 3);
  assert.equal(result.result.index, 3); assert.equal(result.result.win, 200);
  assert.equal(h.record.game.credits, 490); assert.equal(h.record.game.bonus, 200); assert.equal(h.record.game.pending, null);
  assert.throws(() => h.act('collect'), /Run/);
  assert.equal(h.run(command, 0).duplicate, true); assert.equal(h.record.game.bonus, 200);
  h.advance(RUN_MS); assert.equal(h.act('collect').result.amount, 200);
  assert.equal(h.record.game.credits, 690);
});
test('free continuation is server-owned, timed, replay-safe and never charges another stake', () => {
  const h = harness(); h.act('open');
  assert.equal(h.act('playSelection', { bets: [1,0,0,0,0,0,0,0] }, 9).result.kind, 'again');
  const args = { id: h.record.game.pending.id, step: 0 };
  assert.throws(() => h.act('continuePlay', args, 3), /Run/);
  h.advance(RUN_MS); const next = h.command('continuePlay', args);
  assert.equal(h.run(next, 3).result.win, 100);
  assert.equal(h.record.game.credits, 495); assert.equal(h.record.game.pending, null);
  assert.equal(h.run(next, 0).duplicate, true);
  h.advance(RUN_MS); assert.throws(() => h.act('continuePlay', args, 3), /局號/);
});
test('resolved play still rejects client payouts, insufficient funds and unstarted continuations', () => {
  const h = harness(); h.act('open');
  assert.throws(() => h.act('playSelection', { bets: [99,99,0,0,0,0,0,0] }, 3), /不足/);
  assert.throws(() => h.act('playSelection', { bets: [1,0,0,0,0,0,0,0], win: 9999 }, 3), /參數/);
  assert.throws(() => h.act('continuePlay', { id: 'invented', step: 0 }, 3), /局號/);
  assert.equal(h.record.game.credits, 500);
});
test('only verified Google identities and allowlisted action fields are accepted', () => {
  for (const auth of [null, { uid: 'x', token: {} }, { uid: 'x', token: { email_verified: true, firebase: { sign_in_provider: 'password' } } }]) assert.throws(() => identityFromAuth(auth));
  const h = harness(); h.act('open');
  for (const [action, args] of [['guess', { choice: 'big', number: 9 }], ['spin', { index: 3 }], ['bet', { index: 0, amount: -5 }], ['collect', { bonus: 9900 }], ['reset', {}]]) {
    assert.throws(() => validateCommand(h.command(action, args)));
  }
  assert.throws(() => validateCommand({ ...h.command('open'), credits: 99999 }));
});
test('server owns spin results and exact payouts, and requires the Run duration', () => {
  const h = harness(); h.act('open'); h.act('bet', { index: 0 }); h.act('spin', {}, 4);
  assert.equal(h.record.game.pending.index, 4); assert.equal(h.record.game.credits, 495);
  const pending = h.record.game.pending;
  assert.throws(() => h.act('settle', { id: pending.id, step: 0 }), /Run/);
  h.advance(RUN_MS);
  assert.equal(h.act('settle', { id: pending.id, step: 0 }).result.win, 50);
  assert.equal(h.act('collect').result.amount, 50); assert.equal(h.record.game.credits, 545);
});
test('identical request replay is idempotent while changed requests and stale tabs are rejected', () => {
  const h = harness(); const opened = h.command('open'); h.run(opened);
  assert.equal(h.run(opened).duplicate, true); assert.equal(h.record.game.credits, 500);
  h.advance(110); const bet = h.command('bet', { index: 0 }); h.run(bet);
  const revision = h.record.revision;
  h.run(bet); assert.equal(h.record.revision, revision); assert.equal(h.record.game.credits, 495);
  assert.throws(() => h.run({ ...bet, args: { index: 1 } }), /不能更改/);
  h.advance(110);
  assert.throws(() => h.run({ ...h.command('bet', { index: 0 }), revision: revision - 1 }), /其他分頁/);
});
test('guesses use only server draws and cannot bypass cooldown by reopening', () => {
  const h = harness(); h.act('open'); h.act('bet', { index: 0 }); h.act('spin', {}, 3); h.advance(RUN_MS);
  h.act('settle', { id: h.record.game.pending.id, step: 0 });
  const guessed = h.act('guess', { choice: 'small' }, 9);
  assert.equal(guessed.result.won, false); assert.equal(h.record.game.bonus, 0);
  h.act('open');
  assert.throws(() => h.act('bet', { index: 0 }), /Run/);
});
test('collection replay never credits twice and a second collection is rejected', () => {
  const h = harness(); h.act('open'); h.act('bet', { index: 0 }); h.act('spin', {}, 3); h.advance(RUN_MS);
  h.act('settle', { id: h.record.game.pending.id, step: 0 }); h.advance(110);
  const command = h.command('collect'); h.run(command);
  assert.equal(h.record.game.credits, 595);
  assert.equal(h.run(command).duplicate, true); assert.equal(h.record.game.credits, 595);
  h.advance(110); assert.throws(() => h.act('collect'), /沒有待領/);
});
test('free spins retain stake once and enforce another full Run interval', () => {
  const h = harness(); h.act('open'); h.act('bet', { index: 0 }); h.act('spin', {}, 9); h.advance(RUN_MS);
  h.act('settle', { id: h.record.game.pending.id, step: 0 }, 3);
  assert.equal(h.record.game.credits, 495); assert.equal(h.record.game.pending.step, 1);
  assert.throws(() => h.act('settle', { id: h.record.game.pending.id, step: 1 }), /Run/);
  h.advance(RUN_MS); assert.equal(h.act('settle', { id: h.record.game.pending.id, step: 1 }).result.win, 100);
});
test('audit preserves exact before and after amounts and receipts stay bounded', () => {
  const h = harness(); h.act('open'); h.act('bet', { index: 0 });
  assert.equal(h.record.engine.lastEvent.before.credits, 500);
  assert.equal(h.record.engine.lastEvent.after.credits, 495);
  for (let i = 0; i < 50; i++) h.act('sound', { enabled: i % 2 === 0 });
  assert.equal(Object.keys(h.record.engine.receipts).length, 32);
});
test('only the verified developer gets a refill and legacy balances are not reset', () => {
  const legacy = openAccount(null); legacy.game.credits = 0; legacy.game.round = 17;
  const command = { action: 'open', args: {}, requestId: 'open_request_000000000001' };
  assert.equal(applyCommand(legacy, command, user).record.game.credits, 0);
  const developer = { ...user, email: 'vincenttuan@gmail.com' };
  const refilled = applyCommand(legacy, command, developer).record;
  assert.equal(refilled.game.credits, 500); assert.equal(refilled.game.round, 17);
  assert.equal(refilled.engine.lastEvent.refill, true);
  legacy.game.credits = 1234;
  assert.equal(applyCommand(legacy, command, user).record.game.credits, 1234);
});
test('legacy pending outcomes cannot be laundered into server-trusted payouts', () => {
  const legacy = openAccount(null); legacy.game.bets[0] = 1;
  legacy.game.pending = { id: 'old-client-chosen-result', index: 3, bets: [99, 0, 0, 0, 0, 0, 0, 0], stakeCost: 5, step: 0 };
  assert.throws(() => applyCommand(legacy, { action: 'open', args: {}, requestId: 'open_request_000000000001' }, user), /管理員確認/);
});
test('unsafe collection cannot corrupt or overflow the saved balance', () => {
  const legacy = openAccount(null); legacy.game.credits = Number.MAX_SAFE_INTEGER; legacy.game.bonus = 1; legacy.game.guessBase = 1;
  assert.throws(() => applyCommand(legacy, { action: 'open', args: {}, requestId: 'open_request_000000000001' }, user), /精確計算/);
  assert.equal(legacy.game.credits, Number.MAX_SAFE_INTEGER); assert.equal(legacy.game.bonus, 1);
});
