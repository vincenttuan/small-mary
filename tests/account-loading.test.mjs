import test from 'node:test';
import assert from 'node:assert/strict';
import { needsAccountOpen } from '../js/account-loading.js';
import { openAccount } from '../js/account-state.js';
const user = { email: 'player@example.com', emailVerified: true, providerData: [{ providerId: 'google.com' }] };
const developer = { ...user, email: 'vincenttuan@gmail.com' };
const saved = () => ({ ...openAccount(null), engine: { version: 2 } });
test('existing verified records load directly without backend initialization', () => {
  for (const credits of [0, 5, 500, 10000]) {
    const record = saved(); record.game.credits = credits;
    assert.equal(needsAccountOpen(record, user), false);
  }
  assert.equal(needsAccountOpen(saved(), developer), false);
});
test('new and legacy records require backend initialization; corrupt data never resets', () => {
  assert.equal(needsAccountOpen(null, user), true);
  assert.equal(needsAccountOpen(openAccount(null), user), true);
  assert.throws(() => needsAccountOpen({ game: { credits: 999999 } }, user));
});
test('developer refill still requires a trusted backend operation and an empty round', () => {
  const record = saved(); record.game.credits = 0;
  assert.equal(needsAccountOpen(record, developer), true);
  assert.equal(needsAccountOpen(record, { ...developer, emailVerified: false }), false);
  record.game.reservedBet = 5; record.game.bets[0] = 1;
  assert.equal(needsAccountOpen(record, developer), false);
});
