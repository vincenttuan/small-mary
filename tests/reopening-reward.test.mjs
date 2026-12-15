import test from 'node:test';
import assert from 'node:assert/strict';
import { planReopeningReward, verifyReopeningReward, REOPENING_ID } from '../server/reopening-reward.js';
import { openAccount } from '../js/account-state.js';
import { applyCommand, validateCommand } from '../server/engine.js';

const user = { email: 'player@example.com', emailVerified: true, providerData: [{ providerId: 'google.com' }] };
function apply(plan) {
  const data = { players: {}, leaderboard: {}, rewardCampaigns: {} };
  for (const [path, value] of Object.entries(plan.updates)) {
    const parts = path.split('/'); let parent = data;
    for (const part of parts.slice(0, -1)) parent = parent[part] ||= {};
    parent[parts.at(-1)] = structuredClone(value);
  }
  return data;
}
test('one atomic reward plan gives every existing account 200, including zero and developer records', () => {
  const players = { zero: openAccount(null, 1), developer: openAccount(null, 2), ordinary: openAccount(null, 3) };
  players.zero.game.credits = 0; players.ordinary.game.bonus = players.ordinary.game.guessBase = 100;
  const originals = structuredClone(players);
  const ranks = { ordinary: { name: '玩家', photoURL: 'https://lh3.googleusercontent.com/photo', country: '' } };
  const plan = planReopeningReward(players, ranks, null, 5000), saved = apply(plan);
  assert.deepEqual(players, originals); assert.equal(plan.summary.count, 3); assert.equal(plan.summary.total, 600);
  for (const uid of Object.keys(players)) {
    assert.deepEqual(saved.players[uid].game, { ...players[uid].game, credits: players[uid].game.credits + 200 });
    assert.equal(saved.players[uid].revision, 1); assert.equal(saved.players[uid].createdAt, players[uid].createdAt);
    assert.equal(saved.players[uid].initialCredits, 500);
    assert.equal(saved.auditEvents[uid][REOPENING_ID].after.bonus, players[uid].game.bonus);
  }
  assert.equal(saved.leaderboard.ordinary.photoURL, ranks.ordinary.photoURL);
  assert.equal(verifyReopeningReward(saved.players, saved.leaderboard, saved.rewardCampaigns[REOPENING_ID]).total, 600);
});
test('a committed campaign never grants again or includes accounts created afterwards', () => {
  const first = apply(planReopeningReward({ old: openAccount(null, 1) }, {}, null, 1000));
  first.players.new = openAccount(null, 2000);
  const retry = planReopeningReward(first.players, first.leaderboard, first.rewardCampaigns[REOPENING_ID], 3000);
  assert.equal(retry.duplicate, true); assert.deepEqual(retry.updates, {});
  assert.equal(first.players.old.game.credits, 700); assert.equal(first.players.new.game.credits, 500);
});
test('reward preserves a server-owned pending round, bonus, cooldown, receipts and audit baseline', () => {
  let record = applyCommand(null, { action: 'open', args: {}, requestId: 'open-request-12345' }, user, { now: 1000 }).record;
  record = applyCommand(record, { action: 'spinSelection', args: { bets: [1,0,0,0,0,0,0,0] }, revision: 0, requestId: 'spin-request-12345' }, user, { now: 1200, draw: 3, roundId: 'server-round-12345' }).record;
  const saved = apply(planReopeningReward({ player: record }, {}, null, 1500)).players.player;
  assert.deepEqual(saved.engine, record.engine); assert.deepEqual(saved.game.pending, record.game.pending);
  assert.equal(saved.game.credits, record.game.credits + 200);
  assert.throws(() => applyCommand(saved, { action: 'collect', args: {}, revision: saved.revision, requestId: 'early-collect-1234' }, user, { now: 1600 }), /Run/);
});
test('malformed account, overflow, partial receipt or conflicting campaign abort the complete plan', () => {
  const record = openAccount(null, 1);
  for (const invalid of [{}, { ...record, game: { ...record.game, credits: Number.MAX_SAFE_INTEGER } },
    { ...record, rewards: { [REOPENING_ID]: { amount: 200 } } }]) {
    assert.throws(() => planReopeningReward({ good: record, bad: invalid }, {}, null, 1000));
    assert.equal(record.game.credits, 500);
  }
  assert.throws(() => planReopeningReward({ a: record }, {}, { id: REOPENING_ID, status: 'pending' }, 1000));
});
test('verification detects a missing recipient, mismatched balance, rank or campaign total', () => {
  const original = apply(planReopeningReward({ a: openAccount(null, 1) }, {}, null, 1000));
  for (const mutate of [x => delete x.players.a, x => x.players.a.game.credits++,
    x => x.leaderboard.a.credits++, x => x.rewardCampaigns[REOPENING_ID].total++,
    x => x.players.a.rewards[REOPENING_ID].amount++]) {
    const broken = structuredClone(original); mutate(broken);
    assert.throws(() => verifyReopeningReward(broken.players, broken.leaderboard, broken.rewardCampaigns[REOPENING_ID]));
  }
});
test('normal gameplay after a grant preserves reward receipt and prevents old revision operations', () => {
  const base = applyCommand(null, { action: 'open', args: {}, requestId: 'open-request-12345' }, user, { now: 1000 }).record;
  const granted = apply(planReopeningReward({ a: base }, {}, null, 1200)).players.a;
  const command = { action: 'playSelection', args: { bets: [1,0,0,0,0,0,0,0] }, requestId: 'spin-request-12345', revision: 0 };
  assert.throws(() => applyCommand(granted, command, user, { now: 2000, draw: 3, roundId: 'server-round-12345' }), /其他分頁/);
  const played = applyCommand(granted, { ...command, revision: 1 }, user, { now: 2000, draw: 3, roundId: 'server-round-12345' }).record;
  assert.equal(played.game.credits, 695); assert.deepEqual(played.rewards, granted.rewards);
});
test('public command allowlist cannot invoke administrative grants or submit reward amounts', () => {
  for (const action of ['grantReopening200', 'reopenAfterRewardVerification', 'reward', 'claim']) {
    assert.throws(() => validateCommand({ action, args: {}, revision: 0, requestId: 'forged-request-123' }));
  }
  assert.throws(() => validateCommand({ action: 'open', args: { amount: 200 }, requestId: 'forged-request-123' }));
});
