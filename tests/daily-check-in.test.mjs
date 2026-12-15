import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCommand, validateCommand } from '../server/engine.js';
import { taipeiDay, dailyReceipt, hasCheckedIn } from '../js/daily-check-in.js';
const user = { email: 'player@example.com', emailVerified: true, providerData: [{ providerId: 'google.com' }] };
const now = Date.parse('2026-12-16T00:00:00Z');
const open = () => applyCommand(null, { action: 'open', args: {}, requestId: 'open-request-12345' }, user, { now: now - 1000 }).record;
const cmd = (revision, id = 'daily-request-1234') => ({ action: 'checkIn', args: {}, requestId: id, revision });
test('new and zero-credit accounts receive exactly 150 with audit and receipt, preserving other data', () => {
  for (const credits of [0, 500]) {
    const record = open(); record.game.credits = credits; record.rewards = { earlier: { amount: 200 } };
    const original = structuredClone(record);
    const result = applyCommand(record, cmd(0), user, { now });
    assert.equal(result.record.game.credits, credits + 150); assert.equal(result.result.day, '2026-12-16');
    assert.equal(result.record.dailyCheckIn.amount, 150); assert.deepEqual(result.record.rewards, record.rewards);
    assert.deepEqual(record, original);
    assert.equal(result.record.engine.lastEvent.after.credits - result.record.engine.lastEvent.before.credits, 150);
    assert.equal(dailyReceipt(result.record.dailyCheckIn).id, 'daily-2026-12-16');
  }
});
test('same ID retry, new ID duplicate and competing tabs cannot receive a second daily grant', () => {
  const first = applyCommand(open(), cmd(0), user, { now });
  const retry = applyCommand(first.record, cmd(0), user, { now: now + 200 });
  assert.equal(retry.duplicate, true); assert.equal(retry.record.game.credits, 650);
  assert.throws(() => applyCommand(first.record, cmd(1, 'second-daily-12345'), user, { now: now + 300 }), /今天已領取/);
  assert.throws(() => applyCommand(first.record, cmd(0, 'other-tab-12345678'), user, { now: now + 400 }), /其他分頁/);
});
test('Taipei midnight permits the next date, not browser date, UTC midnight or missed-day accumulation', () => {
  const before = Date.parse('2026-12-16T15:59:59.000Z'), after = Date.parse('2026-12-16T16:00:00.000Z');
  const first = applyCommand(open(), cmd(0), user, { now: before });
  assert.equal(first.result.day, '2026-12-16');
  const next = applyCommand(first.record, cmd(1, 'next-day-12345678'), user, { now: after });
  assert.equal(next.result.day, '2026-12-17'); assert.equal(next.record.game.credits, 800);
  const later = applyCommand(next.record, cmd(2, 'later-day-1234567'), user, { now: after + 7 * 86400000 });
  assert.equal(later.record.game.credits, 950);
  assert.equal(taipeiDay(after - 1), '2026-12-16'); assert.equal(taipeiDay(after + .5), '2026-12-17');
  assert.throws(() => applyCommand(first.record, cmd(1, 'utc-midnight-12345'), user, { now: Date.parse('2026-12-16T15:59:59.500Z') }), /今天已領取/);
});
test('receipt eviction and frontend clock changes do not erase the authoritative daily claim', () => {
  let record = applyCommand(open(), cmd(0), user, { now }).record;
  for (let i = 1; i <= 34; i++) record = applyCommand(record, { action: 'sound', args: { enabled: true }, revision: record.revision, requestId: `sound-request-${String(i).padStart(8, '0')}` }, user, { now: now + i * 200 }).record;
  assert.equal(record.engine.receipts['daily-request-1234'], undefined);
  assert.equal(hasCheckedIn(record.dailyCheckIn, now + 86400000), false); // A fake client clock changes presentation only.
  assert.throws(() => applyCommand(record, cmd(record.revision, 'new-daily-1234567'), user, { now: now + 8000 }), /今天已領取/);
});
test('claim rejects unfinished gameplay, unsafe amounts and corrupt daily records without changing money', () => {
  for (const mutate of [r => { r.game.bonus = r.game.guessBase = 10; },
    r => { r.game.bets[0] = 1; r.game.reservedBet = 5; },
    r => { r.game.credits = Number.MAX_SAFE_INTEGER - 100; },
    r => { r.dailyCheckIn = { day: '2026-12-15' }; }]) {
    const record = open(); mutate(record); const original = structuredClone(record);
    assert.throws(() => applyCommand(record, cmd(0), user, { now })); assert.deepEqual(record, original);
  }
  const record = open(); record.engine.lockedUntil = now + 3000;
  assert.throws(() => applyCommand(record, cmd(0), user, { now }), /Run/);
});
test('public daily command accepts no amount, date, UID, timestamp or extra fields', () => {
  for (const args of [[], { amount: 999 }, { day: '2099-01-01' }, { uid: 'other' }, { now: 99999999 }]) {
    assert.throws(() => validateCommand({ ...cmd(0), args }));
  }
  assert.throws(() => validateCommand({ ...cmd(0), date: '2099-01-01' }));
});
