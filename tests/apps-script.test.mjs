import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { createHmac } from 'node:crypto';

const source = await readFile(new URL('../apps-script/Code.gs', import.meta.url), 'utf8');
function fixture(email = 'tester@example.com', shared = {}) {
  const uid = shared.uid || 'tester';
  let beforeWrite = null, deferredPath = null, afterPropertyRead = null; const deferredWrites = [];
  let now = 100000, held = false, uuid = 0, failAfterWrite = false;
  const store = shared.store || { serviceStatus: { gameEnabled: true }, players: {}, leaderboard: {}, auditEvents: {} };
  const properties = shared.properties || new Map([['DRAW_SECRET', 'test-only-secret']]);
  const cached = shared.cached || new Map();
  const io = { batches: [], patches: [], reads: [], fetches:0, propertyReads:0, propertyWrites:0, cacheReads:0, cacheWrites:0, lockAttempts:0 }; let failedRead = null;
  const claims = { aud: 'small-mary-vincenttuan', iss: 'https://securetoken.google.com/small-mary-vincenttuan', sub: uid, exp: 9999999999, firebase: { sign_in_provider: 'google.com' } };
  const token = 'header.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.signature';
  const response = (code, body, etag) => ({ getResponseCode: () => code, getContentText: () => JSON.stringify(body), getAllHeaders: () => ({ETag:etag||JSON.stringify(body??null)}) });
  const context = vm.createContext({ console, Date: class extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: body => ({ body, setMimeType() { return this; } }) },
    ScriptApp: { getOAuthToken: () => 'test-owner-token' },
    CacheService: { getScriptCache: () => ({ get: key => {io.cacheReads++;return cached.get(key)||null;},
      put: (key,value)=>{io.cacheWrites++;cached.set(key,value);},remove:key=>{io.cacheWrites++;cached.delete(key);}, getAll: keys => Object.fromEntries(keys.filter(k => cached.has(k)).map(k => [k, cached.get(k)])),
      putAll: values => { for (const [key, value] of Object.entries(values)) cached.set(key, value); } }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: key => {io.propertyReads++;const value=properties.get(key)||null;if(afterPropertyRead){const hook=afterPropertyRead;afterPropertyRead=null;hook(key,value);}return value;},setProperty:(key,value)=>{io.propertyWrites++;properties.set(key,value);},deleteProperty:key=>{io.propertyWrites++;properties.delete(key);} }) },
    LockService: { getScriptLock: () => ({ waitLock() { if(held)throw Error('locked');held=true; }, tryLock() { io.lockAttempts++;if (held) return false; held = true; return true; }, hasLock: () => held, releaseLock: () => { held = false; } }) },
    Utilities: { getUuid: () => '00000000-0000-4000-8000-' + String(++uuid).padStart(12, '0'),
      computeHmacSha256Signature: (input, secret) => [...createHmac('sha256', secret).update(input).digest()],
      formatDate: () => '2026-12-15', base64DecodeWebSafe: value => Buffer.from(value, 'base64url'), newBlob: value => ({ getDataAsString: () => value.toString() }) },
    UrlFetchApp: { fetch(url, options) {
      io.fetches++;
      if (url.startsWith('https://identitytoolkit.googleapis.com/')) {
        if (JSON.parse(options.payload).idToken !== token) return response(400, {});
        return response(200, { users: [{ localId: uid, emailVerified: true, email, displayName: '測試玩家', providerUserInfo: [{ providerId: 'google.com', rawId: shared.subject }] }] });
      }
      assert.equal(options.headers.Authorization, 'Bearer test-owner-token');
      const path = new URL(url).pathname.replace(/\.json$/, '').split('/').filter(Boolean);
      if (options.method === 'get') {
        io.reads.push({ path: path.join('/'), held });
        if (path.join('/') === failedRead) return response(503, {});
        return response(200, path.reduce((data, key) => data?.[key], store) ?? null);
      }
      assert.equal(held, false, 'no network writes inside global quota lock');
      const submitted=JSON.parse(options.payload||'null');
      const override=new URL(url).searchParams.get('auth_variable_override');
      const operationPath=override?Object.keys(submitted).find(k=>k.startsWith('players/'))||path.join('/'):path.join('/');
      if (deferredPath === operationPath) { deferredPath = null; deferredWrites.push(() => context.UrlFetchApp.fetch(url, options)); throw new Error('network timeout; commit outcome unknown'); }
      if (beforeWrite) { const hook = beforeWrite; beforeWrite = null; hook(operationPath, options); }
      const old=path.reduce((data,key)=>data?.[key],store)??null;
      if(options.headers['if-match'] && options.headers['if-match']!==JSON.stringify(old))return response(412,old);
      const data=submitted;
      function put(parts,value) {
        if(!parts.length){for(const key of Object.keys(store))delete store[key];Object.assign(store,value);return;}
        let parent=store;for(const key of parts.slice(0,-1))parent=parent[key]??={};
        if(value===null)delete parent[parts.at(-1)];else parent[parts.at(-1)]=value;
      }
      if(options.method==='put') {
        io.patches.push({[path.join('/')]:data});put(path,data);
      } else {
        assert.equal(options.method,'patch');
        if(Object.keys(data).some(k=>k.startsWith('players/'))){
          assert.ok(override,'no blind account PATCH');
          const auth=JSON.parse(override);
          assert.equal(auth.uid,'small-mary-backend-v1');assert.equal(auth.token.server_write,true);
          // Only a concurrency model; tests/concurrent-rules.mjs validates the
          // real rule expressions against the Firebase emulator and REST.
          for(const [key,record] of Object.entries(data).filter(([k])=>k.startsWith('players/'))){
            const uid=key.split('/')[1],prior=old?.players?.[uid];
            const validVersion=record.revision===(prior?prior.revision+1:0);
            const event=data['auditEvents/'+uid+'/'+record.engine.lastEvent.requestId];
            const ranking=data['leaderboard/'+uid]||old?.leaderboard?.[uid];
            const monitor=data['monitorPlayers/'+uid];
            if(old?.serviceStatus?.gameEnabled!==true && !(old?.serviceStatus?.developerTesting===true && record.monitorMeta?.developer===true))return response(403,{error:'Permission denied'});
            if(prior?.moderation?.suspended===true || (event?.action==='checkIn'&&old?.serviceStatus?.dailyCheckInEnabled!==true))return response(403,{error:'Permission denied'});
            if(!validVersion||!event||event.revision!==record.revision||!monitor||monitor.revision!==record.revision||ranking?.credits!==record.game.credits)return response(403,{error:'Permission denied'});
          }
        }else if(override)return response(403,{error:'Permission denied'});
        io.patches.push(data);
        for(const [key,value] of Object.entries(data))put([...path,...key.split('/')],value);
      }
      if(failAfterWrite){failAfterWrite=false;throw new Error('lost response after commit');}
      return response(200,data);
    }, fetchAll(requests) {
      assert.equal(held, false, 'network batches must not hold the global quota lock');
      io.batches.push(requests.map(request => new URL(request.url).pathname));
      return requests.map(({url, ...options}) => this.fetch(url, options));
    } },
  });
  if(shared.usage||shared.summary)context.ArcadeUsage={recordUsage:input=>{assert.equal(held,false,'usage report must not hold game lock');return shared.usage?shared.usage(input):{schemaVersion:1,status:'unavailable',aggregateRecorded:true};},getQuotaSummary:()=>shared.summary?.()};
  vm.runInContext(source, context);
  return { store, properties, cached, token, context, io, afterPropertyRead(fn){afterPropertyRead=fn;}, beforeWrite(fn) { beforeWrite=fn; }, deferWrite(path) { deferredPath=path; }, flushDeferred() { return deferredWrites.shift()(); }, failRead(path) { failedRead = path; },
    advance(ms) { now += ms; }, loseReply() { failAfterWrite = true; },
    post(command, idToken = token) { return JSON.parse(context.doPost({ postData: { contents: JSON.stringify({ command, idToken }) } }).body); } };
}
const command = (action, revision, args = {}, id = action) => ({ action, args, revision, requestId: `${id}_request_000000000001` });

test('score reads share one unlocked versioned batch and bonus-only changes do not broadcast leaderboard revisions', () => {
  const f = fixture(); assert.equal(f.post(command('open')).ok, true);
  assert.equal(f.io.batches.length, 1); assert.equal(f.io.batches[0].length, 2);
  f.advance(6000); f.context.serverRandom = () => 3;
  assert.equal(f.post(command('playSelection', 0, {bets:[1,0,0,0,0,0,0,0]})).ok, true);
  const ranking = structuredClone(f.store.leaderboard.tester);
  f.advance(6000); f.context.serverRandom = () => 9;
  assert.equal(f.post(command('guess', 1, {choice:'big'})).ok, true);
  assert.deepEqual(f.store.leaderboard.tester, ranking);
  assert.equal(f.io.patches.at(-1)['leaderboard/tester'], undefined);
  assert.ok(f.io.patches.some(p=>p['players/tester']?.revision===2));
  f.advance(6000); assert.equal(f.post(command('collect', 2)).ok, true);
  assert.ok(f.store.leaderboard.tester.credits > ranking.credits);
  assert.ok(f.io.reads.filter(x=>x.path.startsWith('players/')).every(x=>!x.held));
});

test('partial batch failure cannot write points; public search releases the score lock before directory reads', () => {
  const f = fixture(); f.post(command('open')); const before = JSON.stringify(f.store.players);
  f.failRead('serviceStatus'); f.advance(16000);
  assert.equal(f.post(command('playSelection', 0, {bets:[1,0,0,0,0,0,0,0]})).error.code, 'unavailable');
  assert.equal(JSON.stringify(f.store.players), before);
  f.failRead(null); f.store.serviceStatus.giftsEnabled = true;
  assert.equal(f.post(command('findPlayers', 0, {query:'測試',offset:0})).ok, true);
  assert.equal(f.io.reads.findLast(x=>x.path==='leaderboard').held, false);
});

test('HTTP admin batch is developer-only, atomic, replay-safe and separated in the ledger', () => {
  const denied=fixture();denied.post(command('open'));
  const grant={action:'adminGrant',requestId:'admin_grant_request_00001',args:{recipientUids:['tester','other'],amount:1000,reason:'測試發放'}};
  assert.equal(denied.post(grant).error.code,'permission-denied');assert.equal(denied.store.players.tester.game.credits,500);
  const f=fixture('vincenttuan@gmail.com');f.post(command('open'));f.store.players.other=structuredClone(f.store.players.tester);f.store.players.other.monitorMeta.developer=false;
  f.loseReply();assert.equal(f.post(grant).ok,false);assert.equal(f.store.players.other.game.credits,1500);
  assert.equal(f.post(grant).ok,true);assert.equal(f.store.players.other.game.credits,1500);
  assert.equal(f.store.monitorPlayers.other.sources.adminGranted,1000);assert.equal(f.store.monitorPlayers.other.sources.gameNet,0);
  assert.equal(f.store.auditEvents.other[grant.requestId].action,'admin-grant');assert.equal(f.store.adminAudit[grant.requestId].total,2000);
  assert.equal(f.post({...grant,args:{...grant.args,amount:500}}).error.code,'already-exists');
});
test('HTTP suspend and resume work in maintenance and cannot be bypassed by old game commands',()=>{
  const f=fixture('vincenttuan@gmail.com');f.post(command('open'));f.store.players.other=structuredClone(f.store.players.tester);f.store.players.other.monitorMeta.developer=false;
  f.store.serviceStatus.gameEnabled=false;
  const cmd={action:'moderate',requestId:'moderate_request_00001',args:{targetUid:'other',suspended:true,expectedVersion:0,reason:'人工查核'}};
  assert.equal(f.post(cmd).ok,true);assert.equal(f.post(cmd).ok,true);assert.equal(f.store.players.other.revision,1);
  assert.equal(f.store.players.other.game.credits,500);assert.equal(f.store.monitorPlayers.other.moderation.suspended,true);
  assert.equal(f.post({...cmd,requestId:'moderate_request_00002',args:{...cmd.args,suspended:false,expectedVersion:1}}).ok,true);
  const ordinary=fixture();ordinary.post(command('open'));ordinary.store.players.tester.moderation={suspended:true,reason:'查核'};
  ordinary.advance(200);assert.equal(ordinary.post(command('bet',0,{index:0})).error.code,'permission-denied');assert.equal(ordinary.store.players.tester.game.credits,500);
});
test('monitor initialization reconstructs historical sources without issuing points and is idempotent',()=>{
  const f=fixture();f.post(command('open'));f.advance(200);f.post(command('bet',0,{index:0}));
  const before=f.store.players.tester.game.credits;f.context.initializeMonitor();f.context.initializeMonitor();
  assert.equal(f.store.players.tester.game.credits,before);assert.equal(f.store.monitorPlayers.tester.sources.spent,5);
  assert.equal(f.store.monitorPlayers.tester.sources.unexplained,0);assert.equal(f.store.serviceStatus.monitorEnabled,true);
});
test('monitor initialization includes legacy users and excludes already embedded campaigns',()=>{
  const f=fixture();f.post(command('open'));
  f.store.players.old=structuredClone(f.store.players.tester);delete f.store.players.old.engine;delete f.store.players.old.monitorMeta;
  f.store.players.old.game.credits=700;f.store.players.old.rewards={campaign:{amount:200,at:500}};
  f.store.auditEvents.old={campaign:{action:'admin-reopening-grant',at:500,revision:1,before:{credits:500},after:{credits:700}}};
  f.context.initializeMonitor();f.context.initializeMonitor();
  assert.equal(Object.keys(f.store.monitorPlayers).length,2);assert.equal(f.store.monitorPlayers.old.sources.baseline,500);
  assert.equal(f.store.monitorPlayers.old.sources.campaigns,200);assert.equal(f.store.monitorPlayers.old.sources.unexplained,0);
  assert.equal(f.store.players.old.engine,undefined);assert.equal(f.store.players.old.game.credits,700);
});
test('generated Apps Script fences account writes and publishes matching leaderboard and audit', () => {
  const f = fixture();
  assert.equal(f.post(command('open')).ok, true);
  f.advance(110); assert.equal(f.post(command('bet', 0, { index: 0 })).ok, true);
  assert.equal(f.store.players.tester.game.credits, 495);
  assert.equal(f.store.leaderboard.tester.credits, 495);
  assert.equal(f.store.auditEvents.tester.bet_request_000000000001.after.credits, 495);
});
test('lost responses retry the same request without a second debit', () => {
  const f = fixture(); f.post(command('open')); f.advance(110); f.loseReply();
  const bet = command('bet', 0, { index: 0 });
  assert.equal(f.post(bet).ok, false);
  const retried = f.post(bet); assert.equal(retried.ok, true); assert.equal(retried.data.duplicate, true);
  assert.equal(f.store.players.tester.game.credits, 495); assert.equal(f.store.players.tester.revision, 1);
});
test('invalid auth, maintenance and exhausted free quotas fail closed', () => {
  const f = fixture();
  assert.equal(f.post(command('open'), 'bad.token.signature').error.code, 'unauthenticated');
  f.store.serviceStatus.gameEnabled = false;
  assert.equal(f.post(command('open')).error.code, 'unavailable');
  f.store.serviceStatus.gameEnabled = true;
  f.properties.set('DAILY_USAGE', JSON.stringify({ day: '2026-12-15', count: 3500 }));
  assert.equal(f.post(command('open')).error.code, 'resource-exhausted');
  assert.deepEqual(f.store.players, {});
});

test('maintenance testing requires both the verified developer identity and admin flag', () => {
  const ordinary = fixture();
  ordinary.store.serviceStatus = { gameEnabled: false, developerTesting: true };
  assert.equal(ordinary.post(command('open')).error.code, 'unavailable');
  const developer = fixture('vincenttuan@gmail.com');
  developer.store.serviceStatus = { gameEnabled: false };
  assert.equal(developer.post(command('open')).error.code, 'unavailable');
  developer.store.serviceStatus.developerTesting = true;developer.advance(16000);
  assert.equal(developer.post(command('open')).ok, true);
  assert.equal(developer.post(command('open'), 'fake.token.signature').error.code, 'unauthenticated');
});

test('editor runtime smoke test uses only synthetic diagnostic records', () => {
  const f = fixture();
  f.context.verifyBackendRuntime();
  assert.equal(f.store.backendChecks.latestRuntime.passed, true);
  assert.deepEqual(f.store.players, {});
  assert.deepEqual(f.store.leaderboard, {});
  assert.deepEqual(f.store.auditEvents, {});
});

test('editor grant is maintenance-only, atomic, retry-safe and verified before reopening', () => {
  const f = fixture(); f.post(command('open'));
  assert.throws(() => f.context.grantReopening200(), /暫停/);
  assert.equal(f.store.players.tester.game.credits, 500);
  f.store.serviceStatus = { gameEnabled: false, developerTesting: true, apiUrl: 'https://script.google.com/macros/s/test-deployment/exec' };
  assert.throws(() => f.context.reopenAfterRewardVerification());
  f.loseReply(); assert.throws(() => f.context.grantReopening200(), /lost response/);
  assert.equal(f.store.players.tester.game.credits, 700);
  f.context.grantReopening200(); assert.equal(f.store.players.tester.game.credits, 700);
  assert.equal(f.store.leaderboard.tester.credits, 700);
  assert.equal(f.store.players.tester.rewards['reopening-20261216'].amount, 200);
  assert.throws(() => f.context.reopenAfterRewardVerification(), /隔離驗收/);
  f.context.verifyBackendRuntime(); f.context.reopenAfterRewardVerification();
  assert.equal(f.store.serviceStatus.gameEnabled, true); assert.equal(f.store.serviceStatus.developerTesting, false);
  f.context.reopenAfterRewardVerification(); assert.equal(f.store.players.tester.game.credits, 700);
});

test('HTTP endpoint rejects all administrative grant and reopen commands', () => {
  const f = fixture(); f.post(command('open'));
  for (const action of ['grantReopening200', 'reopenAfterRewardVerification', 'planReopeningReward']) {
    f.advance(1000); assert.equal(f.post(command(action, 0)).error.code, 'invalid-argument');
  }
  assert.equal(f.store.players.tester.game.credits, 500);
});

test('daily feature requires runtime verification; HTTP retry cannot double-credit a committed claim', () => {
  const f = fixture(); f.post(command('open')); f.advance(200);
  assert.equal(f.post(command('checkIn', 0)).error.code, 'unavailable');
  assert.throws(() => f.context.enableDailyCheckIn(), /隔離驗收/);
  f.context.verifyBackendRuntime(); f.context.enableDailyCheckIn();
  assert.equal(f.store.serviceStatus.dailyCheckInEnabled, true);
  const claim = command('checkIn', 0); f.loseReply(); assert.equal(f.post(claim).ok, false);
  const retry = f.post(claim);
  assert.equal(retry.ok, true); assert.equal(retry.data.duplicate, true);
  assert.equal(f.store.players.tester.game.credits, 650); assert.equal(f.store.leaderboard.tester.credits, 650);
  assert.equal(f.store.auditEvents.tester.checkIn_request_000000000001.result.amount, 150);
  f.advance(200); assert.equal(f.post(command('checkIn', 1, {}, 'other-tab')).error.code, 'already-exists');
  assert.equal(f.store.players.tester.game.credits, 650);
});

test('daily claims still require Google identity and reject client dates, amounts and user IDs', () => {
  const f = fixture(); f.store.serviceStatus.dailyCheckInEnabled = true;
  f.post(command('open')); f.advance(200);
  assert.equal(f.post(command('checkIn', 0), 'forged.token.signature').error.code, 'unauthenticated');
  for (const args of [{ amount: 9000 }, { day: '2099-01-01' }, { uid: 'victim' }]) {
    assert.equal(f.post(command('checkIn', 0, args)).error.code, 'invalid-argument');
  }
  f.store.serviceStatus.gameEnabled = false;
  assert.equal(f.post(command('checkIn', 0)).error.code, 'aborted');
  assert.equal(f.store.players.tester.game.credits, 500);
});

test('gift endpoint commits seven paths atomically and lost replies never transfer twice', () => {
  const f=fixture(); f.post(command('open')); f.advance(200);
  f.store.players.receiver=structuredClone(f.store.players.tester);
  f.store.leaderboard.receiver={name:'收件者',credits:500,revision:0};
  const gift=command('gift',0,{recipientUid:'receiver',amount:150});
  assert.equal(f.post(gift).error.code,'unavailable');
  assert.throws(()=>f.context.enableGifts(),/隔離驗收/);
  f.context.verifyBackendRuntime(); f.context.enableGifts();
  f.loseReply(); assert.equal(f.post(gift).ok,false);
  const retry=f.post(gift); assert.equal(retry.ok,true); assert.equal(retry.data.duplicate,true);
  assert.equal(f.store.players.tester.game.credits,350); assert.equal(f.store.players.receiver.game.credits,650);
  assert.equal(f.store.leaderboard.tester.credits,350); assert.equal(f.store.leaderboard.receiver.credits,650);
  assert.equal(Object.keys(f.store.giftTransfers.tester).length,1);
  assert.equal(f.store.auditEvents.receiver[retry.data.result.id].after.credits,650);
  assert.equal(f.post(command('gift',1,{recipientUid:'receiver',amount:999})).error.code,'invalid-argument');
  assert.equal(f.post({...gift,args:{...gift.args,amount:200}}).error.code,'already-exists');
});
test('gift search returns public profiles, throttles repeated searches and cannot mutate points', () => {
  const f=fixture(); f.post(command('open')); f.store.serviceStatus.giftsEnabled=true;
  for(let i=0;i<125;i++) f.store.leaderboard['player'+i]={name:'朋友'+i,credits:i,email:'hidden@example.com'};
  const search=command('findPlayers',0,{query:'朋友124',offset:0});
  const found=f.post(search); assert.equal(found.ok,true); assert.equal(found.data.players[0].uid,'player124');
  assert.deepEqual(Object.keys(found.data.players[0]).sort(),['name','photoURL','uid']);
  assert.equal(f.post(search).error.code,'resource-exhausted');
  assert.equal(f.post(search,'fake.token.signature').error.code,'unauthenticated');
  assert.equal(f.store.players.tester.game.credits,500);
  assert.equal(f.post(command('enableGifts',0)).error.code,'invalid-argument');
});

test('verified developer can send all points and refill only through the existing trusted rule', () => {
  const f=fixture('vincenttuan@gmail.com'); f.post(command('open')); f.advance(200);
  f.store.serviceStatus.giftsEnabled=true;
  f.store.players.receiver=structuredClone(f.store.players.tester);
  f.store.leaderboard.receiver={name:'隔離收件者',credits:500,revision:0};
  const gift=command('gift',0,{recipientUid:'receiver',amount:500});
  const sent=f.post(gift); assert.equal(sent.ok,true);
  assert.equal(f.store.players.tester.game.credits,0); assert.equal(f.store.players.receiver.game.credits,1000);
  assert.equal(f.post(gift).data.duplicate,true);
  f.advance(200); assert.equal(f.post(command('open',undefined,{},'refill')).ok,true);
  assert.equal(f.store.players.tester.game.credits,500);
  assert.equal(f.store.auditEvents.tester.refill_request_000000000001.refill,true);
  assert.equal(f.post(gift).data.duplicate,true); assert.equal(f.store.players.receiver.game.credits,1000);
  assert.equal(f.post(gift,'fake.token.signature').error.code,'unauthenticated');
});


test('different players complete while the first network write is delayed; no global score queue', () => {
  const a=fixture(); a.post(command('open'));
  const b=fixture('other@example.com',{store:a.store,properties:a.properties,uid:'other'}); b.post(command('open'));
  a.advance(200); b.advance(200); a.deferWrite('players/tester');
  assert.equal(a.post(command('bet',0,{index:0})).ok,false);
  assert.equal(b.post(command('bet',0,{index:1})).ok,true);
  assert.equal(a.store.players.other.game.credits,495);
  assert.equal(a.flushDeferred().getResponseCode(),200);
  assert.equal(a.post(command('bet',0,{index:0})).data.duplicate,true);
  assert.equal(a.store.players.tester.game.credits,495);
});

test('late same-account write cannot overwrite a newer committed receipt', () => {
  const a=fixture(); a.post(command('open'));
  const b=fixture('tester@example.com',{store:a.store,properties:a.properties});
  a.advance(200);b.advance(200); a.deferWrite('players/tester');
  assert.equal(a.post(command('bet',0,{index:0},'old')).ok,false);
  const won=b.post(command('bet',0,{index:1},'new'));assert.equal(won.ok,true);
  assert.equal(a.flushDeferred().getResponseCode(),403);
  assert.equal(a.store.players.tester.game.credits,495);
  assert.equal(a.store.players.tester.game.bets[0],0);assert.equal(a.store.players.tester.game.bets[1],1);
  assert.ok(a.store.players.tester.engine.receipts[command('bet',0,{},'new').requestId]);
  assert.equal(a.post(command('bet',0,{index:0},'old')).error.code,'revision-conflict');
  assert.equal(a.store.players.tester.game.credits,495);
});

test('same-ID race commits once and retries the durable original receipt', () => {
  const a=fixture();a.post(command('open'));a.advance(200);
  const b=fixture('tester@example.com',{store:a.store,properties:a.properties});b.advance(200);
  const cmd=command('bet',0,{index:0});
  a.beforeWrite(path=>{assert.equal(path,'players/tester');assert.equal(b.post(cmd).ok,true);});
  assert.equal(a.post(cmd).error.code,'aborted');
  assert.equal(a.post(cmd).data.duplicate,true); assert.equal(a.store.players.tester.game.credits,495);
});

test('late gift root CAS cannot roll back a simultaneous ordinary account update', () => {
  const a=fixture();a.post(command('open'));a.store.serviceStatus.giftsEnabled=true;
  a.store.players.other=structuredClone(a.store.players.tester);a.store.leaderboard.other={name:'other',credits:500,revision:0};
  const b=fixture('other@example.com',{store:a.store,properties:a.properties,uid:'other'});b.advance(200);a.advance(200);
  a.deferWrite('');const gift=command('gift',0,{recipientUid:'other',amount:50},'gift');
  assert.equal(a.post(gift).ok,false);assert.equal(b.post(command('bet',0,{index:0})).ok,true);
  assert.equal(a.flushDeferred().getResponseCode(),412);
  assert.equal(a.store.players.tester.game.credits,500);assert.equal(a.store.players.other.game.credits,495);
  assert.equal(a.post(gift).ok,true);assert.equal(a.store.players.tester.game.credits,450);assert.equal(a.store.players.other.game.credits,545);
});

test('root batch committed first fences an older account write in the reverse order', () => {
  const a=fixture();a.post(command('open'));a.store.serviceStatus.giftsEnabled=true;
  a.store.players.other=structuredClone(a.store.players.tester);a.store.leaderboard.other={name:'other',credits:500,revision:0};
  const b=fixture('other@example.com',{store:a.store,properties:a.properties,uid:'other'});b.advance(200);a.advance(200);
  b.deferWrite('players/other');assert.equal(b.post(command('bet',0,{index:0})).ok,false);
  assert.equal(a.post(command('gift',0,{recipientUid:'other',amount:50},'gift')).ok,true);
  assert.equal(b.flushDeferred().getResponseCode(),403);
  assert.equal(a.store.players.tester.game.credits,450);assert.equal(a.store.players.other.game.credits,550);
});

test('lost atomic response leaves all projections committed, replay does not write again',()=>{
  const a=fixture();a.post(command('open'));a.advance(200);a.loseReply();
  const bet=command('bet',0,{index:0});assert.equal(a.post(bet).ok,false);
  assert.equal(a.store.players.tester.game.credits,495);
  assert.equal(a.store.monitorPlayers.tester.credits,495);
  assert.equal(a.store.leaderboard.tester.credits,495);
  const writes=a.io.patches.length;assert.equal(a.post(bet).data.duplicate,true);
  assert.equal(a.io.patches.length,writes);
});

test('network budget refunds unused reservation and rejects quota overflow before score I/O', () => {
  const a=fixture();a.post(command('open'));
  const used=JSON.parse(a.properties.get('DAILY_NETWORK_USAGE'));assert.equal(used.count,4);
  a.properties.set('DAILY_NETWORK_USAGE',JSON.stringify({...used,count:17980}));
  a.advance(200);const old=a.store.players.tester.game.credits;
  assert.equal(a.post(command('bet',0,{index:0})).error.code,'resource-exhausted');
  assert.equal(a.store.players.tester.game.credits,old);
});


test('parallel runtime exercises actual storage only inside isolated backendChecks',()=>{
  const f=fixture();f.context.verifyConcurrentBackendRuntime();
  assert.deepEqual(f.store.players,{});assert.deepEqual(f.store.leaderboard,{});
  assert.equal(f.store.backendChecks.concurrencyLatest.passed,true);
  assert.equal(f.store.backendChecks.concurrencyLatest.players,3);
  assert.equal(f.io.fetches,20,'minimal cloud runtime budget, including denied writes and final marker');
  const verified=JSON.parse(f.properties.get('CONCURRENCY_RUNTIME'));assert.equal(verified.schema,2);
});

test('maintenance preserves original flags and cannot resume before old executions drain',()=>{
  const f=fixture();f.context.verifyConcurrentBackendRuntime();
  f.context.beginConcurrencyMaintenance();assert.equal(f.store.serviceStatus.gameEnabled,false);
  assert.equal(f.store.serviceStatus.developerTesting,false);
  assert.throws(()=>f.context.finishConcurrencyMaintenance(),/排空/);
  const backup=JSON.parse(f.properties.get('CAS_MAINTENANCE'));assert.equal(backup.gameEnabled,true);
  assert.equal(backup.resumeAfter-backup.startedAt,480000);
  f.context.beginConcurrencyMaintenance();assert.equal(JSON.parse(f.properties.get('CAS_MAINTENANCE')).id,backup.id);
});

test('Google daily quota errors stop repeated fetches briefly without changing scores',()=>{
  const f=fixture();f.post(command('open'));f.advance(200);
  const original=f.context.UrlFetchApp.fetch;let attempts=0;
  f.context.UrlFetchApp.fetch=()=>{attempts++;throw Error('單日叫用下列服務的次數過多：urlfetch。');};
  const bet=command('bet',0,{index:0});
  assert.equal(f.post(bet).error.code,'resource-exhausted');
  assert.match(f.post(bet).error.message,/未確認操作已保留/);
  assert.equal(attempts,1);assert.equal(f.store.players.tester.game.credits,500);
  f.advance(300001);f.context.UrlFetchApp.fetch=original;
  assert.equal(f.post(bet).ok,true);assert.equal(f.store.players.tester.game.credits,495);
});

test('cold/warm/duplicate/expired requests use 4/3/2/4 fetches and count Properties operations',()=>{
  const f=fixture();const measure=fn=>{const before={fetch:f.io.fetches,read:f.io.propertyReads,write:f.io.propertyWrites};const result=fn();return {result,fetch:f.io.fetches-before.fetch,properties:f.io.propertyReads-before.read+f.io.propertyWrites-before.write};};
  let sample=measure(()=>f.post(command('open')));assert.equal(sample.fetch,4);assert.equal(sample.properties,7);
  f.advance(200);sample=measure(()=>f.post(command('bet',0,{index:0})));assert.equal(sample.fetch,3);assert.equal(sample.properties,7);
  sample=measure(()=>f.post(command('bet',0,{index:0})));assert.equal(sample.result.data.duplicate,true);assert.equal(sample.fetch,2);assert.equal(sample.properties,7);
  f.advance(16000);sample=measure(()=>f.post(command('clear',1)));assert.equal(sample.fetch,4);
  f.cached.clear();sample=measure(()=>f.post(command('clear',1)));assert.equal(sample.fetch,3);assert.equal(sample.result.data.duplicate,true);
  sample=measure(()=>f.post(command('bet',0,{index:0},'old')));assert.equal(sample.fetch,2);assert.equal(sample.result.error.code,'revision-conflict');
});

test('cached enabled status cannot bypass maintenance, revoked daily reward or fresh suspension',()=>{
  for(const gate of ['maintenance','daily','suspension']) {
    const f=fixture();f.store.serviceStatus.dailyCheckInEnabled=true;f.post(command('open'));f.advance(200);
    if(gate==='maintenance')f.store.serviceStatus.gameEnabled=false;
    if(gate==='daily')f.store.serviceStatus.dailyCheckInEnabled=false;
    if(gate==='suspension')f.store.players.tester.moderation={suspended:true};
    const result=f.post(command(gate==='daily'?'checkIn':'bet',0,gate==='daily'?{}:{index:0}));
    assert.equal(result.ok,false);assert.equal(f.store.players.tester.game.credits,500);
    assert.equal(f.store.players.tester.revision,0);
  }
});

test('search throttle rejects before database reads and never signals an owner quota outage',()=>{
  const f=fixture();f.post(command('open'));f.store.serviceStatus.giftsEnabled=true;
  const cmd=command('findPlayers',0,{query:'friend',offset:0});f.post(cmd);
  const before=f.io.fetches,reads=f.io.reads.length;
  const result=f.post(cmd);assert.equal(result.error.code,'resource-exhausted');assert.equal(result.error.reason,undefined);
  assert.equal(f.io.fetches-before,1);assert.equal(f.io.reads.length,reads);
});

test('daily outage survives cache eviction, returns remaining delay, and leases a single recovery probe',()=>{
  const a=fixture();a.post(command('open'));a.advance(200);
  const original=a.context.UrlFetchApp.fetch;
  a.context.UrlFetchApp.fetch=()=>{throw Error('Service invoked too many times: urlfetch.');};
  const bet=command('bet',0,{index:0});const failure=a.post(bet);
  assert.equal(failure.error.reason,'google-urlfetch-daily');assert.equal(failure.error.scope,'owner');assert.equal(failure.error.retryAfterMs,300000);
  a.cached.clear();a.advance(299000);const before=a.io.fetches;
  assert.equal(a.post(bet).error.retryAfterMs,1000);assert.equal(a.io.fetches,before);
  const b=fixture('tester@example.com',{store:a.store,properties:a.properties,cached:a.cached});b.advance(300201);
  a.advance(1001);let competitor;
  a.context.UrlFetchApp.fetch=(...args)=>{if(!competitor)competitor=b.post(bet);return original(...args);};
  assert.equal(a.post(bet).ok,true);assert.equal(competitor.error.reason,'google-urlfetch-daily');assert.equal(b.io.fetches,0);
  assert.equal(a.properties.has('MARY_URLFETCH_CIRCUIT_V1'),false);assert.equal(a.store.players.tester.game.credits,495);
});

test('late missing breaker read never erases a concurrent positive outage cache',()=>{
  const a=fixture(),b=fixture('tester@example.com',{store:a.store,properties:a.properties,cached:a.cached});
  a.afterPropertyRead((key)=>{assert.equal(key,'MARY_URLFETCH_CIRCUIT_V1');b.context.recordMaryQuotaOutage();});
  a.context.checkMaryQuotaCircuit();
  assert.ok(JSON.parse(a.cached.get('MARY_URLFETCH_CIRCUIT_V1')).state);
  assert.throws(()=>a.context.checkMaryQuotaCircuit(),e=>e.reason==='google-urlfetch-daily');assert.equal(a.io.fetches,0);
});

test('late successful probe cannot clear a newer confirmed outage',()=>{
  const a=fixture();a.context.recordMaryQuotaOutage();a.advance(300001);a.context.checkMaryQuotaCircuit();
  const b=fixture('tester@example.com',{store:a.store,properties:a.properties,cached:a.cached});b.advance(300100);b.context.recordMaryQuotaOutage();
  a.context.maryFetch('https://identitytoolkit.googleapis.com/fake',{payload:JSON.stringify({idToken:a.token})});
  a.context.finishMaryQuotaProbe();assert.ok(a.properties.has('MARY_URLFETCH_CIRCUIT_V1'));
  assert.throws(()=>a.context.checkMaryQuotaCircuit(),e=>e.reason==='google-urlfetch-daily');
});

test('short throttles, transport failures, and forged JSON cannot claim owner daily quota exhaustion',()=>{
  for(const message of ['Service invoked too many times in a short time: urlfetch. Try Utilities.sleep(1000) between calls.','HTTP 429','connection timeout']){
    const f=fixture();f.context.UrlFetchApp.fetch=()=>{throw Error(message);};
    assert.equal(f.post(command('open')).error.reason,undefined);assert.equal(f.properties.has('MARY_URLFETCH_CIRCUIT_V1'),false);
  }
  const f=fixture();f.context.doPost({postData:{contents:'urlfetch daily quota'}});
  assert.equal(f.properties.has('MARY_URLFETCH_CIRCUIT_V1'),false);assert.equal(f.io.fetches,0);
});

test('obviously invalid token claims cost no UrlFetch; forged plausible claims still require Google',()=>{
  const f=fixture(),claims=JSON.parse(Buffer.from(f.token.split('.')[1],'base64url'));
  const make=value=>'header.'+Buffer.from(JSON.stringify(value)).toString('base64url')+'.forged';
  for(const value of [null,{...claims,aud:'another-project'},{...claims,iss:'https://invalid.example'},
    {...claims,sub:123},{...claims,sub:'bad/uid'},{...claims,exp:1},{...claims,exp:'9999999999'},
    {...claims,firebase:{sign_in_provider:'password'}}])assert.equal(f.post(command('open'),make(value)).error.code,'unauthenticated');
  assert.equal(f.io.fetches,0);
  assert.equal(f.post(command('open'),make(claims)).error.code,'unauthenticated');assert.equal(f.io.fetches,1);
  assert.deepEqual(f.store.players,{});
});

test('availability check is exactly one GET and cannot alter game or acceptance state',()=>{
  const f=fixture(),before=JSON.stringify(f.store),properties=[...f.properties];
  const result=f.context.checkUrlFetchAvailability();assert.equal(result.available,true);
  assert.equal(f.io.fetches,1);assert.equal(f.io.patches.length,0);
  assert.equal(JSON.stringify(f.store),before);assert.deepEqual([...f.properties],properties);
});

test('an obsolete positive cache after recovery is removed once, avoiding repeated locks',()=>{
  const f=fixture();f.cached.set('MARY_URLFETCH_CIRCUIT_V1',JSON.stringify({state:{until:99999},expires:9999999}));
  f.context.checkMaryQuotaCircuit();assert.equal(f.io.lockAttempts,1);assert.equal(f.cached.has('MARY_URLFETCH_CIRCUIT_V1'),false);
  f.context.checkMaryQuotaCircuit();assert.equal(f.io.lockAttempts,1);assert.equal(f.io.fetches,0);
});

const usageReply=(count=1000)=>({schemaVersion:1,status:'ok',windowMs:86400000,limit:1000,count,isLowerBound:count===1000,warning:count===1000,asOf:100000,nextExpiryAt:86500000,warningClearsAt:count===1000?86500000:null});
const quotaSummary=()=>({schemaVersion:1,status:'ok',asOf:100000,quotaLimit:20000,actualRemaining:null,
  referenceRemaining:null,windowMs:86400000,bucketMs:60000,completeWindow:false,recordedTotal:1600,lastQuotaErrorAt:null,
  games:['small-mary','golden-poker-5pk','golden-poker-7pk'].map((gameId,i)=>({gameId,status:'ok',recorded:[1200,300,100][i],trackingSince:1000,lastRecordedAt:99000,lastQuotaErrorAt:null}))});

test('quotaStatus requires verified developer, uses one auth fetch and zero database IO; summary follows attempt report',()=>{
  const order=[],f=fixture('vincenttuan@gmail.com',{subject:'developer-google',usage:input=>{order.push('report');assert.equal(input.events[0].count,1);return {...usageReply(1),aggregateRecorded:true};},summary:()=>{order.push('summary');return {...quotaSummary(),privateKey:'not-exposed'};}});
  const before=JSON.stringify(f.store),reply=f.post({action:'quotaStatus'});
  assert.equal(reply.ok,true);assert.equal(reply.data.recordedTotal,1600);assert.equal(reply.data.actualRemaining,null);
  assert.equal(reply.data.privateKey,undefined);assert.deepEqual(order,['report','summary']);assert.equal(f.io.fetches,1);
  assert.equal(reply.usage.aggregateRecorded,undefined);
  assert.equal(f.io.reads.length,0);assert.equal(f.io.patches.length,0);assert.equal(JSON.stringify(f.store),before);
  assert.equal(f.properties.has('DAILY_NETWORK_USAGE'),false);
  const result=f.post({action:'quotaStatus',args:{}});assert.equal(result.error.code,'invalid-argument');assert.equal(f.io.patches.length,0);assert.equal(order.filter(x=>x==='summary').length,1);
});
test('quotaStatus refuses players and forged identities without totals or rejection writes',()=>{
  let summaries=0;const f=fixture(undefined,{summary:()=>{summaries++;return quotaSummary();}});
  assert.equal(f.post({action:'quotaStatus'}).error.code,'permission-denied');assert.equal(f.io.fetches,1);assert.equal(summaries,0);assert.equal(f.io.patches.length,0);
  assert.equal(f.post({action:'quotaStatus'},'bad-token').error.code,'unauthenticated');assert.equal(f.io.fetches,1);
  const claims=JSON.parse(Buffer.from(f.token.split('.')[1],'base64url'));claims.email='vincenttuan@gmail.com';
  const forged='header.'+Buffer.from(JSON.stringify(claims)).toString('base64url')+'.forged';
  assert.equal(f.post({action:'quotaStatus'},forged).error.code,'unauthenticated');assert.equal(f.io.fetches,2);assert.equal(summaries,0);
});
test('quotaStatus handles outage and summary failure without pretending zero or changing balances',()=>{
  let summaries=0;const f=fixture('vincenttuan@gmail.com',{summary:()=>{summaries++;throw Error('storage');}});
  const reply=f.post({action:'quotaStatus'});assert.equal(reply.ok,true);assert.deepEqual(reply.data,{schemaVersion:1,status:'unavailable',actualRemaining:null});
  f.properties.set('MARY_URLFETCH_CIRCUIT_V1',JSON.stringify({until:400000}));
  assert.equal(f.post({action:'quotaStatus'}).error.reason,'google-urlfetch-daily');assert.equal(summaries,1);assert.equal(f.io.fetches,1);assert.equal(f.io.patches.length,0);
});
test('aggregate reporting must succeed in this execution before fresh summary; private flag never leaks',()=>{
  let summaries=0;
  const f=fixture('vincenttuan@gmail.com',{subject:'developer',usage:()=>({...usageReply(1),aggregateRecorded:true}),summary:()=>{summaries++;return quotaSummary();}});
  assert.equal(f.post({action:'quotaStatus'}).data.status,'ok');assert.equal(summaries,1);
  f.context.ArcadeUsage.recordUsage=()=>({...usageReply(2),aggregateRecorded:false});
  const r=f.post({action:'quotaStatus'});assert.equal(r.usage.status,'ok');assert.equal(r.usage.aggregateRecorded,undefined);assert.equal(r.data.status,'unavailable');assert.equal(summaries,1);
  f.context.ArcadeUsage.recordUsage=()=>{throw Error('storage failure');};
  assert.equal(f.post({action:'quotaStatus'}).data.status,'unavailable');assert.equal(summaries,1);
  const game=f.post(command('open'));assert.equal(game.ok,true);assert.equal(game.data.state.credits,500);
});
test('only actual daily dispatch failure flags aggregate exhaustion; cooldown and malformed tokens do not report',()=>{
  for(const [message,expected] of [['Service invoked too many times: urlfetch.',true],['Service invoked too many times in a short time: urlfetch.',false],['network timeout',false]]){
    const reports=[],f=fixture(undefined,{usage:input=>reports.push(input)});
    f.context.UrlFetchApp.fetch=()=>{throw Error(message);};
    f.post(command('open'));assert.equal(reports.length,1);assert.equal(reports[0].googleSubject,null);assert.equal(reports[0].quotaExhausted,expected);assert.equal(reports[0].events[0].count,1);
    if(expected){f.post(command('open'));assert.equal(reports.length,1);}
  }
});
test('quota summary allowlist keeps incomplete, corrupt, and inflated remaining estimates unknown',()=>{
  for(const change of [s=>({...s,referenceRemaining:18400}),s=>({...s,completeWindow:true,referenceRemaining:18400}),s=>({...s,recordedTotal:0}),s=>({...s,games:[]})]){
    const f=fixture('vincenttuan@gmail.com',{summary:()=>change(quotaSummary())});
    assert.equal(f.post({action:'quotaStatus'}).data.status,'unavailable');assert.equal(f.io.fetches,1);
  }
  const f=fixture('vincenttuan@gmail.com',{summary:()=>{const s=quotaSummary();s.games[1]={gameId:'golden-poker-5pk',status:'not-recorded',recorded:null,trackingSince:null,lastRecordedAt:null,lastQuotaErrorAt:null};return {...s,status:'partial',recordedTotal:1300};}});
  const r=f.post({action:'quotaStatus'}).data;assert.equal(r.status,'partial');assert.equal(r.referenceRemaining,null);assert.equal(r.recordedTotal,1300);
});
test('quota summary allows dated full-span reference but never invents remaining for no records',()=>{
  const f=fixture('vincenttuan@gmail.com',{summary:()=>({...quotaSummary(),asOf:100000000,completeWindow:true,referenceRemaining:18400})});
  const full=f.post({action:'quotaStatus'}).data;assert.equal(full.referenceRemaining,18400);assert.equal(full.actualRemaining,null);
  f.context.ArcadeUsage.getQuotaSummary=()=>({...quotaSummary(),status:'partial',recordedTotal:null,games:quotaSummary().games.map(g=>({gameId:g.gameId,status:'not-recorded',recorded:null,trackingSince:null,lastRecordedAt:null,lastQuotaErrorAt:null}))});
  const empty=f.post({action:'quotaStatus'}).data;assert.equal(empty.recordedTotal,null);assert.equal(empty.referenceRemaining,null);assert.equal(empty.completeWindow,false);
});
test('verified Google subject reports exact dispatched attempts once, including auth, without extra fetches',()=>{
  const reports=[];const f=fixture(undefined,{subject:'google-synthetic',usage:input=>{reports.push(JSON.parse(JSON.stringify(input)));return {...usageReply(),googleSubject:'must-not-leak',token:'must-not-leak'};}});
  const result=f.post(command('open'));assert.equal(result.ok,true);assert.equal(result.usage.warning,true);assert.equal(f.io.fetches,4);assert.equal(reports.length,1);
  assert.equal(reports[0].googleSubject,'google-synthetic');assert.equal(reports[0].gameId,'small-mary');assert.deepEqual(reports[0].events,[{at:100000,count:4}]);
  assert.equal(JSON.stringify(result).includes('must-not-leak'),false);assert.equal(JSON.stringify(f.store).includes('google-synthetic'),false);
  f.advance(500);assert.equal(f.post(command('open')).ok,true);assert.equal(reports.length,2);assert.deepEqual(reports[1].events,[{at:100500,count:2}]);assert.equal(f.io.fetches,6);
});
test('library unavailable, throws, or returns malformed data cannot replace committed game success',()=>{
  for(const usage of [undefined,()=>{throw Error('library locked');},()=>({status:'ok',count:0})]){
    const f=fixture(undefined,{subject:'google-synthetic',usage});const reply=f.post(command('open'));
    assert.equal(reply.ok,true);assert.deepEqual(reply.usage,{schemaVersion:1,status:'unavailable'});assert.equal(reply.data.state.credits,500);assert.equal(f.io.fetches,4);
  }
});
test('missing Google rawId still permits gameplay but never reports another identity',()=>{
  const reports=[];const f=fixture(undefined,{usage:input=>reports.push(input)});const result=f.post(command('open'));
  assert.equal(result.ok,true);assert.equal(result.usage.status,'unavailable');assert.equal(reports.length,1);assert.equal(reports[0].googleSubject,null);
  assert.equal(f.post(command('open'),'invalid').usage,undefined);assert.equal(reports.length,1);
});
test('failed authenticated fetch and original-ID retry each report their actual attempts',()=>{
  const reports=[],f=fixture(undefined,{subject:'google-synthetic',usage:input=>{reports.push(JSON.parse(JSON.stringify(input)));return usageReply(5);}});
  f.post(command('open'));f.advance(2000);f.loseReply();
  const c=command('bet',0,{index:0});const failed=f.post(c);assert.equal(failed.ok,false);assert.equal(failed.usage.count,5);assert.equal(reports[1].events[0].count,3);assert.equal(f.store.players.tester.game.credits,495);
  f.advance(2000);assert.equal(f.post(c).ok,true);assert.equal(reports[2].events[0].count,2);assert.equal(f.store.players.tester.game.credits,495);
});
test('error-path monitoring fetch is counted, invalid auth and cooldown remain unattributed',()=>{
  const reports=[],f=fixture(undefined,{subject:'google-synthetic',usage:input=>{reports.push(JSON.parse(JSON.stringify(input)));return usageReply(4);}});
  const reply=f.post({action:'unknown',args:{},requestId:'invalid-request'});assert.equal(reply.ok,false);assert.equal(reports[0].events[0].count,f.io.fetches);assert.equal(f.io.fetches,2);
  const calls=f.io.fetches,claims=JSON.parse(Buffer.from(f.token.split('.')[1],'base64url'));
  const forged='header.'+Buffer.from(JSON.stringify(claims)).toString('base64url')+'.forged';
  f.post(command('open'),forged);assert.equal(f.io.fetches,calls+1);assert.equal(reports.length,2);assert.equal(reports[1].googleSubject,null);assert.equal(reports[1].events[0].count,1);
  f.properties.set('MARY_URLFETCH_CIRCUIT_V1',JSON.stringify({until:400000}));f.post(command('open'));assert.equal(reports.length,2);assert.equal(f.io.fetches,calls+1);
  const beforeGet=f.io.fetches;
  assert.equal(JSON.parse(f.context.doGet().body).usageVersion,1);
  assert.equal(f.io.fetches,beforeGet);assert.equal(reports.length,2);
});
test('wrapper records failed fetchAll dispatch length and timestamp without counting a reserved budget',()=>{
  const f=fixture();f.context.beginMaryUsage();f.context.trustedMaryUsage({googleSubject:'synthetic'});const reports=[];
  f.context.ArcadeUsage={recordUsage:input=>{reports.push(JSON.parse(JSON.stringify(input)));return usageReply(3);}};
  f.context.UrlFetchApp.fetchAll=()=>{throw Error('partial network failure');};
  assert.throws(()=>f.context.maryFetchAll([{url:'a'},{url:'b'},{url:'c'}]));f.advance(7);
  f.context.UrlFetchApp.fetch=()=>{throw Error('failed attempt');};assert.throws(()=>f.context.maryFetch('a',{}));
  f.context.finishMaryUsage();assert.deepEqual(reports[0].events,[{at:100000,count:3},{at:100007,count:1}]);
  f.context.finishMaryUsage();assert.equal(reports.length,1);
});
