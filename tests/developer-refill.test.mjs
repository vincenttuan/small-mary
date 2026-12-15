import test from 'node:test';
import assert from 'node:assert/strict';
import { openAccount, readAccount, changeAccount, refillDeveloperAccount } from '../js/account-state.js';
import { placeBet, startSpin, settleSpin, guess } from '../js/core.js';

const developer = { email: 'vincenttuan@gmail.com', emailVerified: true, providerData: [{ providerId: 'google.com' }] };
const empty = () => ({ ...openAccount(null, 123), revision: 7, game: { ...openAccount(null).game, credits: 0 } });

test('verified developer refills an exhausted account exactly once without resetting progress', () => {
  const original = empty(); original.game.round = 9;
  const next = refillDeveloperAccount(original, developer);
  assert.equal(next.game.credits, 500); assert.equal(next.revision, 8);
  assert.equal(next.createdAt, 123); assert.equal(next.game.round, 9);
  assert.equal(original.game.credits, 0);
  assert.equal(refillDeveloperAccount(next, developer), undefined);
});

test('ordinary, unverified, missing and non-Google identities cannot refill', () => {
  for (const user of [null, { ...developer, email: 'someone@gmail.com' },
    { ...developer, emailVerified: false }, { ...developer, providerData: [{ providerId: 'password' }] }]) {
    assert.equal(refillDeveloperAccount(empty(), user), undefined);
  }
  assert.equal(refillDeveloperAccount(null, developer), undefined);
});

test('developer refill waits for the last stake and bonus to finish', () => {
  let record = empty(); record.game.credits = 5;
  assert.equal(refillDeveloperAccount(record, developer), undefined);
  record = changeAccount(record, s => placeBet(s, 0)).record;
  assert.equal(record.game.credits, 0);
  assert.equal(refillDeveloperAccount(record, developer), undefined);
  record = changeAccount(record, s => startSpin(s, () => 3, 'last')).record;
  assert.equal(refillDeveloperAccount(record, developer), undefined);
  record = changeAccount(record, s => settleSpin(s, 'last', 0)).record;
  assert.equal(refillDeveloperAccount(record, developer), undefined);
  record = changeAccount(record, s => guess(s, 'small', () => 9)).record;
  assert.equal(readAccount(refillDeveloperAccount(record, developer)).credits, 500);
});
