import test from 'node:test';
import assert from 'node:assert/strict';
import { createCommandConfirmation } from '../js/command-confirmation.js';
import { applyCommand } from '../server/engine.js';

const user = { email: 'player@example.com', emailVerified: true, providerData: [{ providerId: 'google.com' }] };
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const flush = () => new Promise(resolve => setImmediate(resolve));
function round() {
  const initial = applyCommand(null, { action: 'open', args: {}, requestId: 'initial-request-id' }, user, { now: 1000 }).record;
  const command = { action: 'playSelection', args: { bets: [1, 0, 0, 0, 0, 0, 0, 0] }, requestId: 'round-request-id-1', revision: initial.revision };
  const applied = applyCommand(initial, command, user, { now: 1200, draw: 3, roundId: 'server-round-id-1' });
  return { initial, command, applied };
}

test('committed backend receipt returns exact payout without waiting for HTTP redirect', async () => {
  const { initial, command, applied } = round(), gate = createCommandConfirmation(), http = deferred();
  gate.observe(initial);
  let sent = 0;
  const done = gate.confirm(command, () => { sent++; return http.promise; });
  await flush();
  gate.observe(applied.record);
  const reply = await done;
  assert.equal(sent, 1); assert.equal(reply.state.bonus, 100);
  assert.deepEqual(reply.result, applied.result);
  assert.equal(reply.receiptRevision, applied.record.revision);
  // A late failure is consumed; it cannot undo the committed result.
  http.reject(new Error('response connection lost')); await flush();
});

test('unmatched request, altered fingerprint, invalid revision and legacy records never confirm', async () => {
  const { initial, command, applied } = round(), gate = createCommandConfirmation(), http = deferred();
  let finished = false;
  const done = gate.confirm(command, () => http.promise).then(value => { finished = true; return value; });
  const invalid = [];
  invalid.push(initial, { ...applied.record, engine: { version: 1 } });
  for (const change of [
    receipt => { receipt.fingerprint = JSON.stringify(['guess', { choice: 'big' }, 0]); },
    receipt => { receipt.revision = 99; },
    receipt => { receipt.revision = 0; },
  ]) {
    const copy = structuredClone(applied.record); change(copy.engine.receipts[command.requestId]); invalid.push(copy);
  }
  const otherId = structuredClone(applied.record); delete otherId.engine.receipts[command.requestId]; invalid.push(otherId);
  for (const record of invalid) { gate.observe(record); await flush(); assert.equal(finished, false); }
  const response = { state: applied.record.game, revision: 1 };
  http.resolve(response); assert.equal(await done, response);
});

test('stale receipt retains its revision so account layer refuses to replay an old outcome', async () => {
  const { command, applied } = round(), gate = createCommandConfirmation();
  const collected = applyCommand(applied.record, { action: 'collect', args: {}, requestId: 'collect-request-id', revision: 1 }, user, { now: 8000 }).record;
  gate.observe(collected);
  gate.observe(applied.record); // Delayed lower revision cannot replace current state.
  const reply = await gate.confirm(command, () => new Promise(() => {}));
  assert.equal(reply.revision, 2); assert.equal(reply.receiptRevision, 1);
  assert.equal(reply.state.bonus, 0); assert.equal(reply.state.credits, 595);
});

test('session reset cancels a pending confirmation and discards old account receipts', async () => {
  const { command, applied } = round(), gate = createCommandConfirmation(), http = deferred();
  const done = gate.confirm(command, () => http.promise);
  const rejected = assert.rejects(done, /帳號狀態已變更/);
  gate.reset(); await rejected;
  http.resolve({ state: applied.record.game }); await flush();
  let finished = false;
  const next = deferred();
  const second = gate.confirm(command, () => next.promise).then(() => { finished = true; });
  await flush(); assert.equal(finished, false);
  next.resolve({}); await second;
});

test('HTTP rejection is propagated when no committed receipt exists', async () => {
  const { command } = round(), gate = createCommandConfirmation();
  await assert.rejects(gate.confirm(command, () => Promise.reject(new Error('insufficient balance'))), /insufficient balance/);
});

test('retry already proven by realtime receipt sends no additional HTTP request', async () => {
  const { command, applied } = round(), gate = createCommandConfirmation();
  gate.observe(applied.record);
  let sent = 0;
  const reply = await gate.confirm(command, () => { sent++; throw new Error('must not send'); });
  assert.equal(sent, 0); assert.equal(reply.receiptRevision, applied.record.revision);
});

test('Score receipt confirms the atomic transfer and cannot authorize a second collection', async () => {
  const { applied } = round(), gate = createCommandConfirmation();
  const command = { action: 'collect', args: {}, requestId: 'collect-request-id', revision: 1 };
  const collected = applyCommand(applied.record, command, user, { now: 8000 });
  const done = gate.confirm(command, () => new Promise(() => {}));
  gate.observe(collected.record);
  const reply = await done;
  assert.equal(reply.result.amount, 100);
  assert.equal(reply.state.bonus, 0); assert.equal(reply.state.credits, 595);
  const duplicate = applyCommand(collected.record, command, user, { now: 8200 });
  assert.equal(duplicate.duplicate, true); assert.equal(duplicate.record.game.credits, 595);
  assert.throws(() => applyCommand(collected.record, { ...command, requestId: 'collect-again-id-1', revision: 2 }, user, { now: 8400 }));
});

test('corrupt snapshots cannot confirm a balance and empty RTDB receipt results remain supported', async () => {
  const { initial } = round(), gate = createCommandConfirmation();
  assert.throws(() => gate.observe({ ...initial, game: { credits: 999999 } }));
  const command = { action: 'sound', args: { enabled: false }, revision: 0, requestId: 'sound-request-id-1' };
  const applied = applyCommand(initial, command, user, { now: 1200 });
  delete applied.record.engine.receipts[command.requestId].result;
  gate.observe(applied.record);
  const reply = await gate.confirm(command, () => new Promise(() => {}));
  assert.deepEqual(reply.result, {}); assert.equal(reply.state.sound, false);
});
