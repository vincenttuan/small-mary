import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { ref, set, get, update, query, orderByChild, limitToLast } from 'firebase/database';
import { readFile } from 'node:fs/promises';
import { openAccount, changeAccount } from '../js/account-state.js';
import { placeBet, startSpin, settleSpin, collect } from '../js/core.js';
import assert from 'node:assert/strict';

const claims = { email: 'tester@example.com', email_verified: true, firebase: { sign_in_provider: 'google.com' } };
const legacy = await initializeTestEnvironment({ projectId: 'demo-small-mary-legacy', database: { host: '127.0.0.1', port: 9127,
  rules: await readFile(new URL('./fixtures/legacy-database.rules.json', import.meta.url), 'utf8') } });
try {
  const db = legacy.authenticatedContext('tester', claims).database();
  const target = ref(db, 'players/tester'); let record = openAccount(null);
  await assertSucceeds(set(target, record));
  for (const operation of [s => placeBet(s, 0), s => startSpin(s, () => 3, 'attacker-selected-result'), s => settleSpin(s, 'attacker-selected-result', 0), collect]) {
    record = changeAccount(record, operation).record; await assertSucceeds(set(target, record));
  }
  assert.equal(record.game.credits, 595);
  console.log('REPRODUCED legacy: client-selected winning slot increases 500 to 595');
  for (const operation of [s => placeBet(s, 0), s => startSpin(s, () => 2, 'forged-bonus'), s => { s.pending = null; s.bonus = 9900; s.guessBase = 9900; }, collect]) {
    record = changeAccount(record, operation).record; await assertSucceeds(set(target, record));
  }
  assert.equal(record.game.credits, 10490);
  console.log('REPRODUCED legacy: unrelated outcome accepted forged bonus of 9900');
} finally { await legacy.cleanup(); }

const env = await initializeTestEnvironment({ projectId: 'demo-small-mary', database: { host: '127.0.0.1', port: 9127,
  rules: await readFile(new URL(process.env.MARY_RULES_FILE || '../firebase/database.rules.json', import.meta.url), 'utf8') } });
try {
  await env.clearDatabase();
  const record = openAccount(null);
  await env.withSecurityRulesDisabled(ctx => set(ref(ctx.database()), { players: { tester: record, other: record },
    leaderboard: { tester: { name: '玩家', credits: 500 }, zero: { name: '零分玩家', credits: 0 } },
    serviceStatus: { gameEnabled: false }, auditEvents: { tester: { request: { credits: 500 } } } }));
  const db = env.authenticatedContext('tester', claims).database();
  const guest = env.unauthenticatedContext().database();
  const developer = env.authenticatedContext('tester', { ...claims, email: 'vincenttuan@gmail.com' }).database();
  for (const client of [db, developer, guest]) {
    for (const path of ['players/tester', 'players/new-user', 'leaderboard/tester', 'auditEvents/tester', 'serviceStatus']) {
      await assertFails(set(ref(client, path), record));
      await assertFails(set(ref(client, path), null));
    }
    await assertFails(update(ref(client, 'players/tester/game'), { credits: 99999, bonus: 9900 }));
    await assertFails(update(ref(client), { 'players/tester/game/credits': 99999, 'leaderboard/tester/credits': 99999 }));
    await assertFails(set(ref(client, 'players/tester/rewards/reopening-20261216'), { amount: 200, beforeCredits: 500, afterCredits: 700 }));
    await assertFails(set(ref(client, 'rewardCampaigns/reopening-20261216'), { status: 'complete', total: 200 }));
    await assertFails(set(ref(client, 'players/tester/dailyCheckIn'), { day: '2099-01-01', amount: 150 }));
    await assertFails(set(ref(client, 'players/tester/dailyCheckIn'), null));
    await assertFails(set(ref(client, 'serviceStatus/dailyCheckInEnabled'), true));
    await assertFails(set(ref(client, 'serviceStatus/giftsEnabled'), true));
    await assertFails(set(ref(client, 'players/tester/giftReceipts'), { forged: { amount: 500 } }));
    await assertFails(set(ref(client, 'giftTransfers/tester/fake-request'), { amount: 500 }));
    await assertFails(set(ref(client, 'giftTransfers/tester'), null));
    await assertFails(update(ref(client), { 'players/tester/game/credits': 450, 'players/other/game/credits': 550 }));
  }
  await assertSucceeds(get(ref(db, 'players/tester')));
  await assertFails(get(ref(db, 'players/other'))); await assertFails(get(ref(guest, 'players/tester')));
  await assertFails(get(ref(db, 'auditEvents/tester'))); await assertFails(get(ref(db, 'players')));
  await assertFails(get(ref(db, 'rewardCampaigns')));
  await assertFails(get(ref(db, 'giftTransfers')));
  await assertFails(get(ref(db, 'players/other/giftReceipts')));
  const top = await assertSucceeds(get(query(ref(db, 'leaderboard'), orderByChild('credits'), limitToLast(100))));
  assert.equal(top.val().zero.credits, 0);
  await assertFails(get(ref(db, 'leaderboard')));
  await assertFails(get(query(ref(db, 'leaderboard'), orderByChild('credits'), limitToLast(101))));
  await assertFails(get(query(ref(guest, 'leaderboard'), orderByChild('credits'), limitToLast(100))));
  await assertSucceeds(get(ref(guest, 'serviceStatus')));
  for(const client of [db,guest,env.authenticatedContext('impostor',{...claims,email:'vincenttuan@gmail.com',email_verified:false}).database(),env.authenticatedContext('impostor',{...claims,email:'vincenttuan@gmail.com',firebase:{sign_in_provider:'password'}}).database()]) {
    for(const path of ['monitorPlayers','monitorAlerts','presence','adminAudit/request_0001']) await assertFails(get(ref(client,path)));
    await assertFails(get(query(ref(client,'monitorTransfers/tester'),orderByChild('at'),limitToLast(50))));
  }
  for(const path of ['monitorPlayers','monitorAlerts','presence','adminAudit/request_0001']) await assertSucceeds(get(ref(developer,path)));
  for(const root of ['auditEvents','monitorTransfers']) {
    await assertSucceeds(get(query(ref(developer,root+'/tester'),orderByChild('at'),limitToLast(50))));
    await assertFails(get(ref(developer,root+'/tester')));
    await assertFails(get(query(ref(developer,root+'/tester'),orderByChild('at'),limitToLast(51))));
  }
  for(const client of [db,developer,guest]) for(const path of ['monitorPlayers/tester','monitorAlerts/tester','adminAudit/request_0001','monitorTransfers/tester/request','players/tester/moderation'])await assertFails(set(ref(client,path),{suspended:false,credits:99999}));
  const telemetry={session:'presence_session_0001',bets:'1,0,0,0,0,0,0,0',visibility:'visible',at:Date.now()};
  await assertSucceeds(set(ref(db,'presence/tester/0'),telemetry));
  await assertSucceeds(get(ref(db,'presence/tester')));await assertFails(get(ref(db,'presence/other')));
  await assertFails(set(ref(db,'presence/other/0'),telemetry));await assertFails(set(ref(guest,'presence/tester/0'),telemetry));
  for(const value of [{...telemetry,credits:1000},{...telemetry,at:Date.now()+60000},{...telemetry,bets:'100,0,0,0,0,0,0,0'},{...telemetry,session:100}])await assertFails(set(ref(db,'presence/tester/1'),value));
  await assertFails(set(ref(db,'presence/tester/8'),telemetry));await assertFails(set(ref(db,'presence/tester/0'),telemetry));
  await assertSucceeds(set(ref(db,'presence/tester/0'),null));
  console.log('PASS monitor rules: verified developer-only data, bounded histories, no client grant/moderation, isolated bounded telemetry');
  console.log('PASS secure rules: all client score/create/delete/audit/ranking writes denied, private reads protected, bounded ranking reads retained');
} finally { await env.cleanup(); }
