import test from 'node:test';
import assert from 'node:assert/strict';
import { sendBackend } from '../js/backend-transport.js';
import { createQuotaGuard } from '../js/arcade-quota.js';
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

const daily={code:'resource-exhausted',reason:'google-urlfetch-daily',scope:'owner',retryAfterMs:300000,message:'quota'};
test('two games share quota backoff; expiry never sends automatically and manual retry keeps the body',async()=>{
  let time=1000,tokens=0;const saved=new Map(),bodies=[];
  const storage={getItem:key=>saved.get(key)||null,setItem:(key,value)=>saved.set(key,value)};
  const mary=createQuotaGuard({storage,now:()=>time}),poker=createQuotaGuard({storage,now:()=>time});
  await assert.rejects(sendBackend({...base,quotaGuard:mary,fetcher:async(_,options)=>{bodies.push(options.body);return {ok:true,json:async()=>({ok:false,error:daily})};}}),{code:daily.code,reason:daily.reason,scope:daily.scope,retryAfterMs:300000});
  const retry={...base,quotaGuard:poker,getToken:async()=>{tokens++;return 'synthetic';},fetcher:async(_,options)=>{bodies.push(options.body);return {ok:true,json:async()=>({ok:true,data:{revision:8}})};}};
  await assert.rejects(sendBackend(retry),{reason:daily.reason});assert.equal(tokens,0);assert.equal(bodies.length,1);
  time+=300000;await new Promise(resolve=>setImmediate(resolve));assert.equal(bodies.length,1);
  assert.equal((await sendBackend(retry)).revision,8);assert.equal(bodies[0],bodies[1]);
});

test('a quota signal arriving while token refresh waits prevents the later POST',async()=>{
  const guard=createQuotaGuard({storage:null});let token,sent=0;
  const result=sendBackend({...base,quotaGuard:guard,getToken:()=>new Promise(resolve=>token=resolve),fetcher:()=>sent++});
  const rejected=assert.rejects(result,{reason:daily.reason});
  guard.observe(daily);token('synthetic');await rejected;assert.equal(sent,0);
});

test('successful state plus quota remains successful while later POSTs are paused',async()=>{
  const guard=createQuotaGuard({storage:null}),data={state:{credits:650},revision:8};
  assert.equal(await sendBackend({...base,quotaGuard:guard,fetcher:async()=>({ok:true,json:async()=>({ok:true,data,quota:daily})})}),data);
  assert.ok(guard.remainingMs()>0);
});

test('a game budget or short throttle does not create an owner-wide browser cooldown',async()=>{
  const guard=createQuotaGuard({storage:null});
  for(const error of [{code:'resource-exhausted',message:'game budget'},{...daily,reason:'short-time'}]){
    await assert.rejects(sendBackend({...base,quotaGuard:guard,fetcher:async()=>({ok:true,json:async()=>({ok:false,error})})}));
    assert.equal(guard.remainingMs(),0);
  }
});

test('usage observer failure never changes success, and authenticated errors may carry an advisory',async()=>{
  const usage={schemaVersion:1,status:'unavailable'},data={revision:8};
  assert.equal(await sendBackend({...base,onUsage:()=>{throw Error('view failed');},fetcher:async()=>({ok:true,json:async()=>({ok:true,data,usage})})}),data);
  assert.equal(await sendBackend({...base,onUsage:async()=>{throw Error('async view failed');},fetcher:async()=>({ok:true,json:async()=>({ok:true,data,usage})})}),data);
  await new Promise(resolve=>setImmediate(resolve));
  const observations=[];await assert.rejects(sendBackend({...base,onUsage:value=>observations.push(value),fetcher:async()=>({ok:true,json:async()=>({ok:false,error:{code:'failed-precondition'},usage})})}),{code:'failed-precondition'});assert.deepEqual(observations,[usage]);
});
test('usage response after original total deadline is ignored without an extra fetch',async()=>{
  let resolve,posts=0;const seen=[];
  const response=sendBackend({...base,timeoutMs:10,onUsage:x=>seen.push(x),fetcher:()=>{posts++;return new Promise(r=>resolve=r);}});
  await assert.rejects(response,{code:'unavailable'});resolve({ok:true,json:async()=>({ok:true,data:{},usage:{warning:true}})});await new Promise(r=>setImmediate(r));assert.deepEqual(seen,[]);assert.equal(posts,1);
});
test('admin receipt send guard can stop new POST while existing HTTP uses session-only usage guard',async()=>{
  let finished=false,resolve;const observations=[];
  const pending=sendBackend({...base,isCurrent:()=>!finished,isUsageCurrent:()=>true,onUsage:x=>observations.push(x),fetcher:()=>new Promise(r=>resolve=r)});
  await new Promise(r=>setImmediate(r));finished=true;const usage={warning:true};resolve({ok:true,json:async()=>({ok:true,data:{},usage})});await pending;assert.deepEqual(observations,[usage]);
});
