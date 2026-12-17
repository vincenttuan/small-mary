import test from 'node:test';
import assert from 'node:assert/strict';
import { createAccountStream } from '../js/account-stream.js';
import { openAccount } from '../js/account-state.js';

const user = { email: 'player@example.com', emailVerified: true, providerData: [{ providerId: 'google.com' }] };
const saved = revision => ({ ...openAccount(null), revision, engine: { version: 2 } });
const flush = () => new Promise(resolve => setImmediate(resolve));
function harness(options = {}) {
  let next, fail, stopped = 0, calls = 0;
  const published = [], errors = [];
  const stream = createAccountStream({ user, canOpen: () => true,
    subscribe(fn, error) { next = fn; fail = error; return () => stopped++; },
    open: async () => { calls++; throw new Error('lost connection'); },
    publish: (record, reply) => published.push({ record, reply }), onError: error => errors.push(error),
    ...options });
  return { stream, next: value => next(value), fail: value => fail(value), published, errors,
    get calls() { return calls; }, get stopped() { return stopped; } };
}
test('existing account renders directly from first subscription without open/get round trips', () => {
  const h = harness(); h.next(saved(3));
  assert.equal(h.calls, 0); assert.equal(h.published[0].reply.state.credits, 500);
  h.next(saved(2)); assert.equal(h.published.length, 1);
  h.stream.close(); assert.equal(h.stopped, 1);
});
test('slow first connection reports once and later snapshot restores without re-login', async () => {
  const h = harness({ slowMs: 5 });
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(h.errors.length, 1); assert.equal(h.calls, 0);
  h.next(saved(0)); assert.equal(h.published.length, 1);
  h.stream.close();
});
test('new account waits for online service; failed open only retries on explicit recovery', async () => {
  let allowed = false;
  const h = harness({ canOpen: () => allowed }); h.next(null);
  assert.equal(h.calls, 0); allowed = true; h.stream.resume(); await flush();
  assert.equal(h.calls, 1); h.stream.resume(); await flush(); assert.equal(h.calls, 1);
  h.stream.retry(); await flush(); assert.equal(h.calls, 2);
  h.stream.close();
});
test('committed first-account stream wins over a lost HTTP response without disabling gameplay', async () => {
  let reject;
  const h = harness({ open: () => new Promise((_, no) => { reject = no; }) });
  h.next(null); h.next(saved(0)); reject(new Error('response lost')); await flush();
  assert.equal(h.published.length, 1); assert.equal(h.errors.length, 0);
  h.stream.close();
});
test('sign-out ignores late open response and late snapshot', async () => {
  let resolve;
  const h = harness({ open: () => new Promise(yes => { resolve = yes; }) });
  h.next(null); h.stream.close(); resolve({ state: saved(0).game, revision: 0 });
  h.next(saved(0)); await flush(); assert.equal(h.published.length, 0);
});
test('corrupt account never opens or manufactures balance', () => {
  const h = harness(); h.next({ version: 1, game: { credits: 999999 } });
  assert.equal(h.errors.length, 1); assert.equal(h.published.length, 0); assert.equal(h.calls, 0);
  h.stream.close();
});
