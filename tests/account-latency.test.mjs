import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { readAccount, isDeveloper } from '../js/account-state.js';
import { createAccountStream } from '../js/account-stream.js';
import { sendBackend } from '../js/backend-transport.js';
import { createQuotaGuard } from '../js/arcade-quota.js';
import { rankLeaderboard } from '../js/leaderboard.js';
import { createCommandConfirmation } from '../js/command-confirmation.js';
import { createCooldownGate } from '../js/cooldown-gate.js';
import { applyCommand } from '../server/engine.js';

// Exercise production account wiring with mocked transports, never real players.
const source = (await readFile(new URL('../js/account.js', import.meta.url), 'utf8'))
  .replace(/^import .*;\r?\n/gm, '').replace('export async function', 'async function')
  .replace('import(sdk + file)', 'loadSdk(file)');
const flush = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

async function fixture(userOverrides = {}) {
  let authChanged, id = 0, clock = 1000;
  const user = { uid: 'synthetic-player', email: 'player@example.com', emailVerified: true,
    providerData: [{ providerId: 'google.com' }], getIdToken: async () => 'test-token', ...userOverrides };
  let record = applyCommand(null, { action: 'open', args: {}, requestId: 'initial-request-id' }, user, { now: clock }).record;
  const status = { gameEnabled: true, apiUrl: 'https://script.google.com/macros/s/test-deployment/exec' };
  const notice = {}, connections = [], usages = [], usageAccounts = [];
  const listeners = new Map(), calls = [], states = [], reads = [], presenceUpdates = [], authCalls = [];
  const snapshot = value => ({ val: () => value });
  const quotaGuard=createQuotaGuard({storage:null,now:()=>clock});
  const emit = (path, value) => listeners.get(path)?.(snapshot(value));
  const sdk = {
    'firebase-app.js': { initializeApp() {} },
    'firebase-auth.js': { getAuth() {}, setPersistence: async () => {}, onAuthStateChanged: (_, fn) => { authChanged = fn; } },
    'firebase-database.js': {
      getDatabase() {}, ref: (_, path) => path, query: path => path, orderByChild() {}, limitToLast() {},
      get: async path => { reads.push(path); return snapshot(path === 'serviceStatus' ? status : record); },
      onValue: (path, fn) => {
        listeners.set(path, fn);
        if (path === '.info/connected') fn(snapshot(true));
        if (path === '.info/serverTimeOffset') fn(snapshot(0));
        if (path === 'serviceStatus') fn(snapshot(status));
        if (path === 'players/synthetic-player') fn(snapshot(record));
        return () => listeners.delete(path);
      },
    },
  };
  const context = vm.createContext({ readAccount, isDeveloper, createAccountStream, rankLeaderboard,
    sendBackend: args => sendBackend({ ...args, quotaGuard, fetcher: context.fetch }),
    createArcadeAuth: async options => {
      assert.equal(options.gameId, 'small-mary'); assert.equal(options.migrateLegacyDefault, false);
      return { app: {}, auth: {}, watch() {}, signIn() { authCalls.push('shared-login'); },
        signOutAll() { authCalls.push('shared-logout'); return authChanged(null); } };
    },
    createCommandConfirmation, createCooldownGate: () => createCooldownGate({ wallNow: () => clock, now: () => clock,
      sleep: async ms => { clock += ms; } }),
    firebaseConfig: {}, loadSdk: file => sdk[file],
    document: { getElementById: () => notice }, crypto: { randomUUID: () => `unique-request-${++id}` },
    AbortSignal: { timeout() {} },
    fetch: (url, options) => { const http = deferred(); calls.push({ http, command: JSON.parse(options.body).command }); return http.promise; },
  });
  vm.runInContext(source + '\nglobalThis.connect = connectAccount;', context);
  const service = await context.connect({ onSession() {}, onState: (state, revision) => states.push({ state, revision }),
    onUsage: value => usages.push(value), onUsageAccount: value => usageAccounts.push(value),
    onConnection: value => connections.push(value), onLeaderboardPresence: value => presenceUpdates.push(value), onError: error => { throw error; } });
  await authChanged(user);
  return { service, calls, states, reads, listeners, usages, usageAccounts, presenceUpdates, authCalls, emit, notice, connections, record: () => record,
    switchToPlayer: () => authChanged({ ...user, email: 'player@example.com' }),
    commit(index, draw = 3) {
      const command = calls[index].command;
      const applied = applyCommand(record, command, user, { now: clock, draw, roundId: `server-round-${index}-identifier` });
      record = applied.record; emit('players/synthetic-player', record); return applied;
    },
    advance(ms) { clock += ms; },
    logout: () => authChanged(null),
  };
}

test('existing credits load without RPC or leaderboard work; leaderboard subscribes only when opened', async () => {
  const f = await fixture();
  assert.equal(f.calls.length, 0); assert.equal(f.reads.length, 0); assert.equal(f.states.at(-1).state.credits, 500);
  assert.equal(f.listeners.has('leaderboard'), false);
  f.service.watchLeaderboard(true); assert.equal(f.listeners.has('leaderboard'), true);
  assert.equal(f.listeners.has('presence'), false);
  f.service.watchLeaderboard(false); assert.equal(f.listeners.has('leaderboard'), false);
});

test('account buttons use shared login and shared logout without changing scoring transports', async () => {
  const f = await fixture();
  await f.service.login(); await f.service.logout();
  assert.deepEqual(f.authCalls, ['shared-login', 'shared-logout']);
  assert.equal(f.calls.length, 0);
  assert.equal(f.listeners.has('players/synthetic-player'), false);
});

test('developer presence is live only while leaderboard is open; stale events cannot cross sessions', async () => {
  const f = await fixture({ email: 'vincenttuan@gmail.com' });
  assert.equal(f.listeners.has('presence'), false);
  f.service.watchLeaderboard(true);
  assert.equal(f.listeners.has('presence'), true);
  const online = { other: { 0: { session: 'synthetic-session' } } };
  f.emit('presence', online); assert.equal(f.presenceUpdates.at(-1), online);
  const old = f.listeners.get('presence');
  f.service.watchLeaderboard(false);
  assert.equal(f.listeners.has('presence'), false);
  old({ val: () => online }); assert.equal(f.presenceUpdates.at(-1), null);
  f.service.watchLeaderboard(true);
  f.emit('presence', online);
  f.emit('.info/connected', false); assert.equal(f.presenceUpdates.at(-1), null);
  f.emit('presence', online); assert.equal(f.presenceUpdates.at(-1), null);
  f.emit('.info/connected', true);
  f.emit('presence', online); assert.equal(f.presenceUpdates.at(-1), online);
  const previousSession = f.listeners.get('presence');
  await f.switchToPlayer();
  assert.equal(f.listeners.has('presence'), false);
  previousSession({ val: () => online }); assert.equal(f.presenceUpdates.at(-1), null);
  await f.logout(); assert.equal(f.listeners.has('leaderboard'), false);
});

test('Spin and guess use committed snapshots while old HTTP replies remain pending; no late retry', async () => {
  const f = await fixture();
  f.advance(300);
  const spin = f.service.change('playSelection', { bets: [1, 0, 0, 0, 0, 0, 0, 0] });
  await flush(); assert.equal(f.calls.length, 1);
  f.commit(0); const won = await spin;
  assert.equal(won.state.bonus, 100); assert.equal(won.receiptRevision, 1);
  const guess = f.service.change('guess', { choice: 'big' });
  await flush(); assert.equal(f.calls.length, 2);
  assert.equal(f.calls[1].command.revision, 1);
  f.commit(1, 9); assert.equal((await guess).state.bonus, 200);
  f.calls[0].http.reject(new Error('old connection lost'));
  f.calls[1].http.reject(new Error('old connection lost'));
  await flush(); assert.equal(f.calls.length, 2);
});

test('sign out cancels receipt waiting and late HTTP cannot publish old account state', async () => {
  const f = await fixture(); f.advance(300);
  const spin = f.service.change('playSelection', { bets: [1, 0, 0, 0, 0, 0, 0, 0] });
  const rejected = assert.rejects(spin, /帳號狀態已變更/);
  await flush(); await f.logout(); await rejected;
  const count = f.states.length;
  f.calls[0].http.resolve({ ok: true, json: async () => ({ ok: true, data: { state: { credits: 9999 }, revision: 50 } }) });
  await flush(); assert.equal(f.states.length, count);
  assert.equal(f.listeners.has('players/synthetic-player'), false);
});


test('reload account keeps one subscription and does not ask Google to sign in again', async () => {
  const f = await fixture();
  f.service.retryLoad();
  assert.equal(f.listeners.has('players/synthetic-player'), true);
  assert.equal(f.authCalls.length, 0); assert.equal(f.reads.length, 0);
  f.emit('.info/connected', false); f.emit('.info/connected', true);
  assert.equal(f.states.at(-1).state.credits, 500);
  await f.logout();
});


test('unknown service is neutral and blocked; explicit maintenance remains enforced', async () => {
  const f = await fixture();
  for (const unknown of [null, {}, { message: 'stale maintenance text' }]) {
    f.emit('serviceStatus', unknown);
    assert.equal(f.notice.textContent, '正在連線，確認遊戲服務狀態…');
    assert.equal(f.notice.hidden, false); assert.equal(f.connections.at(-1), false);
  }
  f.emit('serviceStatus', { gameEnabled: false, message: '系統維護中' });
  assert.equal(f.notice.textContent, '系統維護中'); assert.equal(f.connections.at(-1), false);
  f.emit('serviceStatus', { gameEnabled: true });
  assert.equal(f.notice.hidden, true); assert.equal(f.connections.at(-1), true);
  f.emit('players/synthetic-player', { ...f.record(), moderation: { suspended: true, reason: '測試停權' } });
  assert.match(f.notice.textContent, /帳號已暫停/); assert.equal(f.connections.at(-1), false);
  await f.logout();
});

test('developer-only maintenance needs explicit service state, not an incomplete snapshot', async () => {
  const f = await fixture({ email: 'vincenttuan@gmail.com' });
  f.emit('serviceStatus', { developerTesting: true });
  assert.equal(f.connections.at(-1), false); assert.match(f.notice.textContent, /正在連線/);
  f.emit('serviceStatus', { gameEnabled: false, developerTesting: true });
  assert.equal(f.connections.at(-1), true); assert.match(f.notice.textContent, /維護測試中/);
  await f.logout();
});


test('CAS conflict retry keeps original request ID and expected revision', async () => {
  const f=await fixture();f.advance(300);
  const args={bets:[1,0,0,0,0,0,0,0]};
  const first=f.service.change('playSelection',args);
  const rejected=assert.rejects(first,{code:'aborted'});await flush();
  f.calls[0].http.resolve({ok:true,json:async()=>({ok:false,error:{code:'aborted',message:'conflict'}})});
  await rejected;
  const retried=f.service.change('playSelection',args);await flush();
  assert.deepEqual(f.calls[1].command,f.calls[0].command);
  f.commit(1);assert.equal((await retried).state.credits,495);
  f.calls[1].http.reject(new Error('late response lost'));await flush();await f.logout();
});

test('confirmed obsolete revision permits a deliberate new command without endless old retries',async()=>{
  const f=await fixture();f.advance(300);
  const args={bets:[1,0,0,0,0,0,0,0]};
  const first=f.service.change('playSelection',args);
  const rejected=assert.rejects(first,{code:'revision-conflict'});await flush();
  f.emit('players/synthetic-player',{...f.record(),revision:1});
  f.calls[0].http.resolve({ok:true,json:async()=>({ok:false,error:{code:'revision-conflict',message:'confirmed stale'}})});
  await rejected;
  const next=f.service.change('playSelection',args);const failed=assert.rejects(next);await flush();
  assert.notEqual(f.calls[1].command.requestId,f.calls[0].command.requestId);
  assert.equal(f.calls[1].command.revision,1);
  f.calls[1].http.reject(new Error('test ended'));await failed;await f.logout();
});

test('quota backoff retains the pending ID and already-known receipt resolves without a new POST',async()=>{
  const f=await fixture();f.advance(300);const args={bets:[1,0,0,0,0,0,0,0]};
  const first=f.service.change('playSelection',args);const failed=assert.rejects(first,{reason:'google-urlfetch-daily'});await flush();
  f.calls[0].http.resolve({ok:true,json:async()=>({ok:false,error:{code:'resource-exhausted',reason:'google-urlfetch-daily',scope:'owner',retryAfterMs:300000}})});
  await failed;await assert.rejects(f.service.change('playSelection',args),{reason:'google-urlfetch-daily'});assert.equal(f.calls.length,1);
  f.commit(0);assert.equal((await f.service.change('playSelection',args)).state.credits,495);assert.equal(f.calls.length,1);
  await f.logout();
});

test('quota expiry only permits a manual retry with the original command',async()=>{
  const f=await fixture();f.advance(300);const args={bets:[1,0,0,0,0,0,0,0]};
  const first=f.service.change('playSelection',args);const failed=assert.rejects(first,{reason:'google-urlfetch-daily'});await flush();
  f.calls[0].http.resolve({ok:true,json:async()=>({ok:false,error:{code:'resource-exhausted',reason:'google-urlfetch-daily',scope:'owner',retryAfterMs:300000}})});await failed;
  f.advance(300001);await flush();assert.equal(f.calls.length,1);
  const retry=f.service.change('playSelection',args);await flush();assert.deepEqual(f.calls[1].command,f.calls[0].command);
  f.commit(1);await retry;f.calls[1].http.reject(new Error('late response'));await flush();await f.logout();
});

test('receipt finishes immediately while original late HTTP delivers usage only to current account',async()=>{
  const f=await fixture({providerData:[{providerId:'google.com',uid:'google-synthetic'}]});f.advance(300);
  const pending=f.service.change('playSelection',{bets:[1,0,0,0,0,0,0,0]});await flush();f.commit(0);await pending;
  assert.equal(f.calls.length,1);assert.deepEqual(f.usages,[]);assert.equal(f.usageAccounts.at(-1),'google-synthetic');
  const usage={schemaVersion:1,status:'ok',warning:true};f.calls[0].http.resolve({ok:true,json:async()=>({ok:true,data:{},usage})});await flush();assert.deepEqual(f.usages,[usage]);await f.logout();assert.equal(f.usageAccounts.at(-1),null);
});
test('late original HTTP cannot show usage after signout or an account switch',async()=>{
  for(const logout of [true,false]){
    const f=await fixture();f.advance(300);const pending=f.service.change('playSelection',{bets:[1,0,0,0,0,0,0,0]});await flush();f.commit(0);await pending;
    if(logout)await f.logout();else await f.switchToPlayer();
    f.calls[0].http.resolve({ok:true,json:async()=>({ok:true,data:{},usage:{warning:true}})});await flush();assert.deepEqual(f.usages,[]);await f.logout();
  }
});
