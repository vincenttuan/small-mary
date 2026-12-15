import test from 'node:test';
import assert from 'node:assert/strict';
import { createCooldownGate } from '../js/cooldown-gate.js';
import { applyCommand } from '../server/engine.js';

function clockFixture() {
  let time = 8000, slept = 0;
  const gate = createCooldownGate({ wallNow: () => time, now: () => time,
    sleep: async ms => { time += ms; slept += ms; },
  });
  return { gate, time: () => time, slept: () => slept };
}
test('absolute server deadline avoids restarting a stale countdown after HTTP transit', async () => {
  const { gate, time, slept } = clockFixture();
  gate.observe({ revision: 5, engine: { lockedUntil: 10000 } });
  gate.reply({ revision: 5, readyInMs: 5000 });
  assert.equal(gate.remaining(), 2100);
  await gate.wait(); assert.equal(time(), 10100); assert.equal(slept(), 2100);
});
test('clock offset and persisted cooldown are respected after refresh', async () => {
  const { gate, time } = clockFixture();
  gate.clockOffset(100000);
  gate.observe({ revision: 8, engine: { lockedUntil: 109000 } });
  gate.observe({ revision: 7, engine: { lockedUntil: 0 } });
  await gate.wait(); assert.equal(time(), 9100);
});
test('missing realtime snapshot uses the conservative response fallback', async () => {
  const { gate, slept } = clockFixture();
  gate.reply({ revision: 3, readyInMs: 1200 });
  await gate.wait(); assert.equal(slept(), 1200);
  gate.reset(); assert.equal(gate.remaining(), 0);
});
test('new snapshot shortens the fallback during the background wait', async () => {
  let time = 8000, gate;
  gate = createCooldownGate({ wallNow: () => time, now: () => time,
    sleep: async ms => { time += ms; gate.observe({ revision: 3, engine: { lockedUntil: 8500 } }); },
  });
  gate.reply({ revision: 3, readyInMs: 5000 });
  await gate.wait(); assert.equal(time, 8600);
});
test('signout or suspension cancels a queued send', async () => {
  const { gate } = clockFixture(); let checks = 0;
  gate.reply({ revision: 3, readyInMs: 5000 });
  await assert.rejects(gate.wait(() => { if (++checks === 2) throw new Error('session changed'); }), /session changed/);
});
test('bypassing the client clock cannot bypass the authoritative server cooldown', async () => {
  const user = { uid: 'test', email: 'test@example.com', emailVerified: true, providerData: [{ providerId: 'google.com' }] };
  const opened = applyCommand(null, { action: 'open', args: {}, requestId: 'open_test_000000001' }, user, { now: 1000 }).record;
  const spun = applyCommand(opened, { action: 'playSelection', args: { bets: [1,0,0,0,0,0,0,0] }, revision: 0, requestId: 'spin_test_000000001' }, user,
    { now: 1200, draw: 3, roundId: 'trusted_round_000000001' }).record;
  const { gate } = clockFixture(); gate.clockOffset(999999); gate.observe(spun);
  await gate.wait();
  assert.throws(() => applyCommand(spun, { action: 'guess', args: { choice: 'big' }, revision: spun.revision, requestId: 'guess_test_00000001' }, user,
    { now: 1400, draw: 9 }), /Run/);
  assert.equal(spun.game.bonus, 100);
});
