// Emulator only. This candidate ruleset is NOT selected by firebase.json.
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { ref, set, get, update } from 'firebase/database';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { applyCommand } from '../server/engine.js';
import { monitorProjection } from '../server/monitor.js';

const env = await initializeTestEnvironment({ projectId: 'demo-small-mary', database: { host:'127.0.0.1',port:9127,
  rules:await readFile(new URL('../firebase/database.concurrent.rules.json',import.meta.url),'utf8') } });
const writer=env.authenticatedContext('small-mary-backend-v1',{server_write:true}).database();
const adapter=vm.createContext({ScriptApp:{getOAuthToken:()=> 'owner'},DATABASE_URL:'http://127.0.0.1:9127',GameError:Error});
vm.runInContext(await readFile(new URL('../server/mary-storage.js',import.meta.url),'utf8'),adapter);
const google={email:'tester@example.com',email_verified:true,firebase:{sign_in_provider:'google.com'}};
let checks=0;
async function passes(promise){await assertSucceeds(promise);checks++;}
async function fails(promise){await assertFails(promise);checks++;}
const user=uid=>({uid,email:uid+'@example.com',emailVerified:true,providerData:[{providerId:'google.com'}]});
const command=(action,revision=0,args={},id=action+'_request_00000001')=>({action,revision,args,requestId:id});
function plan(uid,current,cmd,now=100000,draw=2){
  const {record}=applyCommand(current,cmd,user(uid),{now,draw,roundId:'test-round-0000000001'});
  const ranking={name:uid,photoURL:'',country:'',credits:record.game.credits,revision:record.revision};
  return {['monitorPlayers/'+uid]:monitorProjection(record,ranking,record.engine.lastEvent,user(uid)),
    ['players/'+uid]:record,['leaderboard/'+uid]:ranking,['auditEvents/'+uid+'/'+cmd.requestId]:record.engine.lastEvent};
}
const read=async path=>{let value;await env.withSecurityRulesDisabled(async ctx=>{value=(await get(ref(ctx.database(),path || '/'))).val();});return value;};
try {
  await env.clearDatabase();
  await env.withSecurityRulesDisabled(ctx=>set(ref(ctx.database(),'serviceStatus'),{gameEnabled:true}));
  const initial=plan('alice',null,command('open'));
  for(const db of [env.unauthenticatedContext().database(),env.authenticatedContext('alice',google).database(),
    env.authenticatedContext('developer',{...google,email:'vincenttuan@gmail.com'}).database(),
    env.authenticatedContext('small-mary-backend-v1',google).database(),
    env.authenticatedContext('impostor',{server_write:true}).database()]){
    await fails(update(ref(db),initial));
    await fails(set(ref(db,'players/alice/game/credits'),9999));
  }
  await passes(update(ref(writer),initial));
  await fails(update(ref(writer),initial));
  const current=await read('players/alice');
  const bet=plan('alice',current,command('bet',0,{index:0}),100200);
  const before=await read('');
  for(const path of ['players/alice','monitorPlayers/alice','auditEvents/alice/bet_request_00000001']){
    const incomplete=structuredClone(bet);delete incomplete[path];
    await fails(update(ref(writer),incomplete));
    assert.deepEqual(await read(''),before);checks++;
  }
  // Same-version requests race at Firebase, not in an application lock.
  const alternate=plan('alice',current,command('bet',0,{index:1},'alternate_request_0001'),100200);
  const raced=await Promise.allSettled([update(ref(writer),bet),update(ref(writer),alternate)]);
  assert.equal(raced.filter(r=>r.status==='fulfilled').length,1);checks++;
  assert.equal((await read('players/alice')).game.credits,495);checks++;
  await fails(update(ref(writer),bet));await fails(update(ref(writer),alternate));
  const winner=await read('players/alice');
  const more=plan('alice',winner,command('bet',1,{index:0},'third_request_0000001'),100400);
  for(const mutate of [
    u=>u['players/alice'].revision++,
    u=>u['players/alice'].game.credits=-1,
    u=>u['players/alice'].game.credits=1.5,
    u=>u['monitorPlayers/alice'].credits++,
    u=>u['leaderboard/alice'].credits++,
    u=>u['auditEvents/alice/third_request_0000001'].after.credits++,
  ]){const bad=structuredClone(more);mutate(bad);await fails(update(ref(writer),bad));}
  await env.withSecurityRulesDisabled(ctx=>set(ref(ctx.database(),'serviceStatus/gameEnabled'),false));
  await fails(update(ref(writer),more));
  await env.withSecurityRulesDisabled(ctx=>set(ref(ctx.database(),'serviceStatus/gameEnabled'),true));
  // 20 unrelated users initialize concurrently, each with an independent revision.
  await Promise.all(Array.from({length:20},(_,i)=>passes(update(ref(writer),plan('user'+i,null,command('open'))))));
  await passes(update(ref(writer),more));
  for(const path of ['players/alice','monitorPlayers/alice','leaderboard/alice','auditEvents/alice/third_request_0000001']){
    await fails(set(ref(writer,path),null));
  }
  await fails(set(ref(writer,'serviceStatus/gameEnabled'),false));
  // Exercise the exact REST mechanism used by Apps Script: an owner credential
  // is explicitly downgraded; the override is not a credential by itself.
  const rest=async(updates,override,token='owner',path='/')=>fetch(`http://127.0.0.1:9127${path}.json?ns=demo-small-mary&auth_variable_override=${encodeURIComponent(JSON.stringify(override))}`,{
    method:'PATCH',headers:{...(token?{Authorization:'Bearer '+token}:{}),'Content-Type':'application/json'},body:JSON.stringify(updates)});
  const override={uid:'small-mary-backend-v1',token:{server_write:true}};
  const restInitial=plan('rest',null,command('open'));
  assert.equal((await rest(restInitial,override)).status,200);checks++;
  assert.ok([401,403].includes((await rest(restInitial,override)).status));checks++;
  assert.ok([401,403].includes((await rest({'serviceStatus/gameEnabled':false},override)).status));checks++;
  // Emulator accepts arbitrary OAuth bearer strings as admin. Test absence of
  // credentials here; real OAuth validation still requires a cloud smoke test.
  const noCredential=await rest(plan('anonymous',null,command('open')),override,null);
  assert.ok([400,401,403].includes(noCredential.status),`invalid credential returned ${noCredential.status}: ${await noCredential.text()}`);checks++;
  const run='isolated-runtime';
  await env.withSecurityRulesDisabled(ctx=>set(ref(ctx.database(),'backendChecks/concurrency-v2/'+run+'/serviceStatus'),{gameEnabled:true}));
  const diagnostic={uid:override.uid,token:{server_write:true,diagnostic_run:run}};
  assert.equal((await rest(plan('probe',null,command('open')),diagnostic,'owner','/backendChecks/concurrency-v2/'+run)).status,200);checks++;
  assert.ok([401,403].includes((await rest(plan('wrong',null,command('open')),override,'owner','/backendChecks/concurrency-v2/'+run)).status));checks++;
  // Use the actual GAS request builder, including silent PATCH and override.
  const send=async request=>{const {url,...options}=request;return fetch(url+'&ns=demo-small-mary',{
    method:options.method.toUpperCase(),headers:options.headers,body:options.payload});};
  const canonical=await read('players/rest');
  const next=plan('rest',canonical,command('bet',0,{index:0}),100200);
  const rootUrl='http://127.0.0.1:9127/.json?ns=demo-small-mary';
  const beforeRoot=await fetch(rootUrl,{headers:{Authorization:'Bearer owner','X-Firebase-ETag':'true'}});
  const rootTag=beforeRoot.headers.get('etag'), rootBody=await beforeRoot.text();
  assert.equal((await send(adapter.maryAtomicRequest(next))).status,204);checks++;
  assert.equal((await fetch(rootUrl,{method:'PUT',headers:{Authorization:'Bearer owner','if-match':rootTag},body:rootBody})).status,412);checks++;
  const latest=await read('players/rest');
  const late=adapter.maryAtomicRequest(plan('rest',latest,command('clear',1),100400));
  const snapshot=await fetch(rootUrl,{headers:{Authorization:'Bearer owner','X-Firebase-ETag':'true'}});
  const batch=await snapshot.json();batch.players.rest.revision++;
  assert.equal((await fetch(rootUrl,{method:'PUT',headers:{Authorization:'Bearer owner','if-match':snapshot.headers.get('etag')},body:JSON.stringify(batch)})).status,200);checks++;
  assert.ok([401,403].includes((await send(late)).status));checks++;
  assert.equal((await read('players/rest')).game.credits,495);checks++;
  await passes(update(ref(writer),plan('fullgame',null,command('open'))));
  let playing=await read('players/fullgame');
  await passes(update(ref(writer),plan('fullgame',playing,command('playSelection',0,{bets:[1,0,0,0,0,0,0,0]}),106000,3)));
  playing=await read('players/fullgame');assert.equal(playing.game.bonus,100);checks++;
  const guessing=plan('fullgame',playing,command('guess',1,{choice:'big'}),112000,9);
  delete guessing['leaderboard/fullgame']; // Existing ranking remains valid for bonus-only events.
  await passes(update(ref(writer),guessing));
  playing=await read('players/fullgame');assert.equal(playing.game.bonus,200);checks++;
  await passes(update(ref(writer),plan('fullgame',playing,command('collect',2),118000)));
  assert.equal((await read('players/fullgame')).game.credits,695);checks++;
  playing=await read('players/fullgame');
  const daily=plan('fullgame',playing,command('checkIn',3),124000);
  await fails(update(ref(writer),daily)); // Commit gate reads current daily flag.
  await env.withSecurityRulesDisabled(ctx=>set(ref(ctx.database(),'serviceStatus/dailyCheckInEnabled'),true));
  await passes(update(ref(writer),daily));
  playing=await read('players/fullgame');
  const lateSound=plan('fullgame',playing,command('sound',4,{enabled:false}),130000);
  await env.withSecurityRulesDisabled(ctx=>set(ref(ctx.database(),'players/fullgame/moderation'),{suspended:true}));
  await fails(update(ref(writer),lateSound));
  assert.equal((await read('players/fullgame')).revision,4);checks++;
  console.log(`PASS ${checks} atomic-rules assertions; no production data or rules changed`);
} finally {await env.cleanup();}



