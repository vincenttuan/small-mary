import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createQuotaStatusController} from '../js/quota-monitor.js';
const snapshot={status:'partial',games:[],referenceRemaining:null,recordedTotal:1500};
function fixture(){
  let session={user:{uid:'developer'},epoch:1,connected:true,endpoint:'mary'},calls=0,finish,fail,view;
  const c=createQuotaStatusController({getSession:()=>session,onChange:v=>view=v,request:()=>{calls++;return new Promise((resolve,reject)=>{finish=resolve;fail=reject;});}});
  return {c,set:s=>session=s,session:()=>session,calls:()=>calls,view:()=>view,resolve:x=>finish(x),reject:x=>fail(x)};
}
test('quota UI only fetches on manual update, with one in flight and no automatic retry',async()=>{
  const f=fixture();for(let i=0;i<5;i++)f.c.sync();assert.equal(f.calls(),0);
  const p=f.c.update();await f.c.update();assert.equal(f.calls(),1);assert.equal(f.view().busy,true);
  f.resolve(snapshot);await p;assert.equal(f.view().snapshot,snapshot);f.c.sync();assert.equal(f.calls(),1);
  const failed=f.c.update();f.reject(Object.assign(Error('daily'),{reason:'google-urlfetch-daily'}));await failed;
  assert.equal(f.calls(),2);assert.equal(f.view().snapshot,snapshot);assert.match(f.view().error,/無法完成身分驗證/);
});
test('quota UI clears private state on logout and ignores late previous-session response',async()=>{
  const f=fixture(),p=f.c.update();f.set(null);f.c.sync();assert.equal(f.view().authorized,false);
  f.resolve(snapshot);await p;assert.equal(f.view().snapshot,null);
  f.set({user:{uid:'new'},epoch:2,connected:true,endpoint:'mary'});f.c.sync();assert.equal(f.view().snapshot,null);assert.equal(f.calls(),1);
});
test('quota UI guards epoch changes even before sync and preserves old snapshot on unavailable result',async()=>{
  const f=fixture(),p=f.c.update();f.set({...f.session(),epoch:2});f.resolve(snapshot);await p;assert.equal(f.view().snapshot,null);
  const success=f.c.update();f.resolve(snapshot);await success;
  const unavailable=f.c.update();f.resolve({status:'unavailable'});await unavailable;assert.equal(f.view().snapshot,snapshot);assert.match(f.view().error,/無法取得/);
  f.set({...f.session(),connected:false});f.c.sync();assert.equal(f.view().canUpdate,false);assert.equal(f.view().snapshot,snapshot);
});
test('global quota panel selects Mary session independent of game tabs and uses read-only transport',async()=>{
  const source=await readFile(new URL('../js/monitor.js',import.meta.url),'utf8');
  const section=source.slice(source.indexOf('const quotaPanel='),source.indexOf('try{usageNotice='));
  assert.match(section,/states\.get\('small-mary'\)/);assert.match(section,/isDeveloper\(s.user\)/);
  assert.match(section,/command:\{action:'quotaStatus'\}/);assert.match(section,/timeoutMs:20000/);
  assert.doesNotMatch(section,/executeAdmin|adminAudit|pendingCommand|setInterval|setTimeout/);
});
