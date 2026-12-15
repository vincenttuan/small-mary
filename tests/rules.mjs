import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { ref, set, get, runTransaction, onValue, query, orderByChild, limitToLast } from 'firebase/database';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { openAccount, readAccount, changeAccount, refillDeveloperAccount } from '../js/account-state.js';
import { placeBet, clearBets, repeatBets, startSpin, settleSpin, guess, collect } from '../js/core.js';
import { leaderboardEntry, rankLeaderboard } from '../js/leaderboard.js';

const env = await initializeTestEnvironment({ projectId: 'demo-small-mary', database: {
  host: '127.0.0.1', port: 9127, rules: await readFile(new URL('../firebase/database.rules.json', import.meta.url), 'utf8'),
} });
const claims = { firebase: { sign_in_provider: 'google.com' } };
const owner = env.authenticatedContext('owner', claims).database();
const other = env.authenticatedContext('other', claims).database();
const guest = env.unauthenticatedContext().database();
const anon = env.authenticatedContext('anon', { firebase: { sign_in_provider: 'anonymous' } }).database();
const target = ref(owner, 'players/owner');
const developerClaims = { ...claims, email: 'vincenttuan@gmail.com', email_verified: true };
const developerUser = { email: developerClaims.email, emailVerified: true, providerData: [{ providerId: 'google.com' }] };
const developer = env.authenticatedContext('developer', developerClaims).database();
const developerRef = ref(developer, 'players/developer');
async function seedDeveloper(record) {
  await env.withSecurityRulesDisabled(ctx => set(ref(ctx.database(), 'players/developer'), record));
}
async function refill() {
  const unsubscribe = onValue(developerRef, () => {});
  try {
    await new Promise((resolve, reject) => onValue(developerRef, resolve, reject, { onlyOnce: true }));
    return await runTransaction(developerRef, record => refillDeveloperAccount(record, developerUser), { applyLocally: false });
  } finally { unsubscribe(); }
}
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
  await check('verified developer refills zero to exactly 500 once across competing transactions', async () => {
    const empty = openAccount(null); empty.game.credits = 0; empty.revision = 5;
    await seedDeveloper(empty);
    const results = await Promise.all([refill(), refill()]);
    assert.equal(results.filter(result => result.committed).length, 1);
    const saved = (await get(developerRef)).val();
    assert.equal(saved.game.credits, 500); assert.equal(saved.revision, 6);
    assert.equal((await refill()).committed, false);
    assert.deepEqual((await get(developerRef)).val(), saved);
  });
  await check('wrong email, unverified email and non-Google sessions cannot use developer refill', async () => {
    const empty = openAccount(null); empty.game.credits = 0; empty.revision = 5;
    await seedDeveloper(empty);
    const topped = refillDeveloperAccount(empty, developerUser);
    for (const token of [{ ...developerClaims, email: 'other@gmail.com' },
      { ...developerClaims, email_verified: false },
      { ...developerClaims, firebase: { sign_in_provider: 'password' } }]) {
      const db = env.authenticatedContext('developer', token).database();
      await assertFails(set(ref(db, 'players/developer'), topped));
    }
    await assertFails(set(ref(developer, 'players/owner'), topped));
  });
  await check('developer cannot refill a positive balance, active stake, pending spin or bonus', async () => {
    const base = openAccount(null); base.game.credits = 5;
    const staked = changeAccount(base, s => placeBet(s, 0)).record;
    const pending = changeAccount(staked, s => startSpin(s, () => 3, 'developer')).record;
    const won = changeAccount(pending, s => settleSpin(s, 'developer', 0)).record;
    for (const record of [base, staked, pending, won]) {
      await seedDeveloper(record);
      const invalid = changeAccount(record, s => { s.credits = 500; }).record;
      await assertFails(set(developerRef, invalid));
    }
    const lost = changeAccount(won, s => guess(s, 'small', () => 9)).record;
    await seedDeveloper(lost);
    assert.equal((await refill()).committed, true);
    assert.equal((await get(developerRef)).val().game.credits, 500);
  });
  await check('developer refill cannot grant an arbitrary amount or change round state', async () => {
    const empty = openAccount(null); empty.game.credits = 0; empty.revision = 5;
    await seedDeveloper(empty);
    for (const amount of [1, 499, 501, 1000]) {
      await assertFails(set(developerRef, changeAccount(empty, s => { s.credits = amount; }).record));
    }
    const invalid = refillDeveloperAccount(empty, developerUser); invalid.game.round++;
    await assertFails(set(developerRef, invalid));
    await assertFails(set(developerRef, null));
  });
  await check('leaderboard publishes only the owner balance and blocks forged entries', async () => {
    const entry = leaderboardEntry({ displayName: '測試玩家', photoURL: 'https://lh3.googleusercontent.com/a/test' }, 0);
    const rankRef = ref(owner, 'leaderboard/owner');
    await assertSucceeds(set(rankRef, entry));
    await assertFails(set(rankRef, { ...entry, credits: 999999 }));
    await assertFails(set(ref(other, 'leaderboard/owner'), entry));
    await assertFails(set(rankRef, { ...entry, email: 'private@example.com' }));
    await assertFails(set(rankRef, { ...entry, country: 'TW' }));
    await assertFails(set(rankRef, { ...entry, photoURL: 'https://evil.test/avatar' }));
    await assertFails(set(rankRef, null));
  });
  await check('rankings include zero scores and require authenticated bounded queries', async () => {
    const small = { owner: leaderboardEntry({ displayName: '零分玩家' }, 0), developer: leaderboardEntry({ displayName: '玩家' }, 500) };
    await env.withSecurityRulesDisabled(ctx => set(ref(ctx.database(), 'leaderboard'), small));
    const top = query(ref(owner, 'leaderboard'), orderByChild('credits'), limitToLast(100));
    const snapshot = await assertSucceeds(get(top));
    assert.deepEqual(rankLeaderboard(snapshot.val()).map(e => e.credits), [500, 0]);
    await assertFails(get(ref(owner, 'leaderboard')));
    await assertFails(get(query(ref(owner, 'leaderboard'), orderByChild('credits'), limitToLast(101))));
    await assertFails(get(query(ref(guest, 'leaderboard'), orderByChild('credits'), limitToLast(100))));
    await assertFails(get(query(ref(anon, 'leaderboard'), orderByChild('credits'), limitToLast(100))));
    await assertFails(get(ref(owner, 'players/developer')));
    const many = Object.fromEntries(Array.from({ length: 125 }, (_, i) => [`rank${i}`, leaderboardEntry({ displayName: '玩家' }, i)]));
    await env.withSecurityRulesDisabled(ctx => set(ref(ctx.database(), 'leaderboard'), many));
    const limited = rankLeaderboard((await get(top)).val());
    assert.equal(limited.length, 100); assert.equal(limited[0].credits, 124); assert.equal(limited[99].credits, 25);
  });
  console.log(`${count} Firebase rule checks passed`);
} finally { await env.cleanup(); }
