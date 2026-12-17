import test from 'node:test';
import assert from 'node:assert/strict';
import { sendBackend } from '../js/backend-transport.js';
const command = { action: 'collect', args: {}, revision: 7, requestId: 'original-request-id' };
const base = { endpoint: 'https://example.invalid', command, getToken: async () => 'synthetic', isCurrent: () => true };
test('slow HTTP is bounded and never automatically doubles traffic', async () => {
  let requests = 0, signal;
  await assert.rejects(sendBackend({ ...base, timeoutMs: 10, fetcher: (_, options) => {
    requests++; signal = options.signal; return new Promise(() => {});
  } }), { code: 'unavailable' });
  assert.equal(requests, 1); assert.equal(signal.aborted, true);
});
test('token refresh has same deadline and cannot send a late request after timeout', async () => {
  let token, requests = 0;
  await assert.rejects(sendBackend({ ...base, timeoutMs: 10,
    getToken: () => new Promise(resolve => { token = resolve; }), fetcher: () => { requests++; } }), { code: 'unavailable' });
  token('late'); await new Promise(resolve => setImmediate(resolve)); assert.equal(requests, 0);
});
test('explicit retry preserves request body and busy response does not retry automatically', async () => {
  const bodies = [];
  const args = { ...base, fetcher: async (_, request) => {
    bodies.push(request.body); return { ok: true, json: async () => ({ ok: false, error: { code: 'resource-exhausted', message: 'busy' } }) };
  } };
  await assert.rejects(sendBackend(args), { code: 'resource-exhausted' });
  assert.equal(bodies.length, 1);
  await assert.rejects(sendBackend(args), { code: 'resource-exhausted' });
  assert.equal(bodies[0], bodies[1]);
});
test('changed session cannot send a request with old token; authoritative reply is unchanged', async () => {
  let sent = 0;
  await assert.rejects(sendBackend({ ...base, isCurrent: () => false, fetcher: () => sent++ }));
  assert.equal(sent, 0);
  const data = { revision: 8, state: { credits: 500 }, receiptRevision: 8 };
  assert.equal(await sendBackend({ ...base, fetcher: async () => ({ ok: true, json: async () => ({ ok: true, data }) }) }), data);
});
