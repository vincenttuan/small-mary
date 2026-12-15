import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { ref, set, get, runTransaction, onValue } from 'firebase/database';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { openAccount, readAccount, changeAccount } from '../js/account-state.js';
import { placeBet, clearBets, repeatBets, startSpin, settleSpin, guess, collect } from '../js/core.js';

const env = await initializeTestEnvironment({ projectId: 'demo-small-mary', database: {
  host: '127.0.0.1', port: 9127, rules: await readFile(new URL('../firebase/database.rules.json', import.meta.url), 'utf8'),
} });
const claims = { firebase: { sign_in_provider: 'google.com' } };
const owner = env.authenticatedContext('owner', claims).database();
const other = env.authenticatedContext('other', claims).database();
const guest = env.unauthenticatedContext().database();
const anon = env.authenticatedContext('anon', { firebase: { sign_in_provider: 'anonymous' } }).database();
const target = ref(owner, 'players/owner');
let count = 0;
async function check(name, fn) { await fn(); console.log('PASS ' + name); count++; }
async function change(operation) {
  const unsubscribe = onValue(target, () => {});
  try {
    await new Promise((resolve, reject) => onValue(target, resolve, reject, { onlyOnce: true }));
    return await runTransaction(target, record => changeAccount(record, operation).record, { applyLocally: false });
  } finally { unsubscribe(); }
}
try {
  await env.clearDatabase();
  await check('Google account gets exactly 500 on creation', async () => {
    await assertSucceeds(set(target, openAccount(null)));
    assert.equal(readAccount((await get(target)).val()).credits, 500);
    const bad = openAccount(null); bad.game.credits = 1000;
    await assertFails(set(ref(other, 'players/other'), bad));
  });
  await check('anonymous and unauthenticated users cannot create or read accounts', async () => {
    await assertFails(get(ref(guest, 'players/owner')));
    await assertFails(set(ref(anon, 'players/anon'), openAccount(null)));
  });
  await check('another Google account cannot read, change or list balances', async () => {
    await assertFails(get(ref(other, 'players/owner')));
    await assertFails(set(ref(other, 'players/owner'), openAccount(null)));
    await assertFails(get(ref(owner, 'players')));
  });
  await check('deleting or resetting an account is forbidden', async () => {
    await assertFails(set(target, null));
    await assertFails(set(target, openAccount(null)));
  });
  await check('real transaction sequence supports bets, clear, free spin, guess and collection', async () => {
    await assertSucceeds(change(s => placeBet(s, 0)));
    await assertSucceeds(change(clearBets));
    await assertSucceeds(change(s => placeBet(s, 0)));
    await assertSucceeds(change(s => startSpin(s, () => 9, 'rules-round')));
    await assertSucceeds(change(s => settleSpin(s, 'rules-round', 0, () => 3)));
    await assertSucceeds(change(s => settleSpin(s, 'rules-round', 1)));
    await assertSucceeds(change(s => guess(s, 'big', () => 9)));
    await assertSucceeds(change(collect));
    assert.equal(readAccount((await get(target)).val()).credits, 695);
    await assertSucceeds(change(repeatBets));
    await assertSucceeds(change(clearBets));
  });
  await check('small BAR pays ten for two presses through cloud settlement and collection', async () => {
    const before = readAccount((await get(target)).val()).credits;
    await assertSucceeds(change(s => { placeBet(s, 0); placeBet(s, 0); placeBet(s, 4); }));
    await assertSucceeds(change(s => startSpin(s, () => 4, 'small-bar')));
    await assertSucceeds(change(s => settleSpin(s, 'small-bar', 0)));
    assert.equal(readAccount((await get(target)).val()).bonus, 10);
    await assertSucceeds(change(collect));
    assert.equal(readAccount((await get(target)).val()).credits, before - 5);
  });
  await check('login initializer leaves existing balance and revision unchanged', async () => {
    const before = (await get(target)).val();
    const opened = await runTransaction(target, current => current === null ? openAccount(null) : undefined, { applyLocally: false });
    assert.equal(opened.committed, false);
    assert.deepEqual(opened.snapshot.val(), before);
  });
  await check('zero account cannot mint credits, bonus, prepaid stakes or delete to restart', async () => {
    const empty = openAccount(null); empty.game.credits = 0; empty.revision = 5;
    await env.withSecurityRulesDisabled(ctx => set(ref(ctx.database(), 'players/owner'), empty));
    for (const field of ['credits', 'bonus', 'reservedBet']) {
      const invalid = structuredClone(empty); invalid.revision++;
      invalid.game[field] = 500;
      await assertFails(set(target, invalid));
    }
    await assertFails(set(target, null));
  });
  console.log(`${count} Firebase rule checks passed`);
} finally { await env.cleanup(); }
