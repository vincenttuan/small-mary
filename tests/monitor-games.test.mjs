import test from 'node:test';
import assert from 'node:assert/strict';
import { gameMonitorRows, gameBetLabel, gameResultLabel, pokerHistory } from '../js/monitor-games.js';
import { monitorCapabilities, pendingAdminKey, createMonitorConnections } from '../js/monitor-connections.js';
import { isDeveloper } from '../js/account-state.js';
const dev={uid:'dev',email:'vincenttuan@gmail.com',emailVerified:true,providerData:[{providerId:'google.com'}]};

test('each game ranks its own balances; online 5PK slots require online true',()=>{
  const players={a:{credits:500,win:100,phase:'holding'},b:{credits:500,phase:'ready'},c:{credits:0,phase:'ready'}};
  const rows=gameMonitorRows('golden-poker-5pk',players,{a:{0:{online:false}},c:{0:{online:false},1:{online:true}}},{},0);
  assert.equal(rows[0].uid,'c');assert.equal(rows.find(p=>p.uid==='a').online,false);
  assert.equal(rows.find(p=>p.uid==='a').bonus,100);assert.equal(rows.find(p=>p.uid==='a').running,true);
  assert.deepEqual(Object.fromEntries(rows.map(p=>[p.uid,p.rank])),{c:3,a:1,b:1});
  assert.equal(gameMonitorRows('golden-poker-7pk',{a:{credits:1,phase:'STAGE_2'}},{a:{0:{visibility:'hidden'}}},{},0)[0].rank,1);
  assert.match(gameMonitorRows('golden-poker-7pk',{a:{credits:1,phase:'STAGE_2'}},{},{},0)[0].status,/第 5 張/);
});
test('poker history orders bounded slots by revision and separates win from credits',()=>{
  const events=pokerHistory({events:{slot0:{revision:32,action:'guess',beforeCredits:500,afterCredits:500,beforeWin:100,afterWin:0},slot31:{revision:31},invalid:{}}});
  assert.deepEqual(events.map(e=>e.revision),[32,31]);assert.equal(events[0].after.credits,500);assert.equal(events[0].after.bonus,0);
  assert.match(gameResultLabel('golden-poker-7pk',events[0]),/100 → 0/);
  assert.equal(gameBetLabel('golden-poker-7pk',50,150),'底注 50 分 · 本局累計 150 分');
});
test('poker management defaults disabled and pending operations are namespaced by game and identity',()=>{
  assert.deepEqual(monitorCapabilities('golden-poker-5pk',{}),{grants:false,moderation:false,transfers:false});
  assert.equal(monitorCapabilities('small-mary',{}).grants,true);
  assert.notEqual(pendingAdminKey('small-mary','dev'),pendingAdminKey('golden-poker-5pk','dev'));
});

function fixture(){
  const authCallbacks=new Map(),listeners=[],reads=[],changes=[];
  const entries=['small-mary','golden-poker-5pk','golden-poker-7pk'].map(id=>({id,app:{id},auth:{id}}));
  function listen(ref,cb,error){const item={...ref,cb,error,active:true};listeners.push(item);return()=>item.active=false;}
  const authSdk={onAuthStateChanged(auth,cb){authCallbacks.set(auth.id,cb);return()=>authCallbacks.delete(auth.id);}};
  const dbSdk={getDatabase:app=>app.id,ref:(db,path)=>({db,path}),onValue:listen,onChildAdded:listen,onChildChanged:listen,onChildRemoved:listen,
    get:async ref=>{reads.push(ref);return {val:()=>({})};}};
  const monitor=createMonitorConnections({entries,authSdk,dbSdk,isDeveloper,onChange:(s,reason)=>changes.push([s.id,reason])});
  return {monitor,authCallbacks,listeners,reads,changes};
}
test('no monitor subscription or read occurs for signed-out, ordinary, unverified or non-Google users',()=>{
  const f=fixture();for(const user of [null,{...dev,email:'student@example.com'},{...dev,emailVerified:false},{...dev,providerData:[{providerId:'password'}]}]){
    for(const cb of f.authCallbacks.values())cb(user);
  }
  assert.equal(f.listeners.length,0);assert.equal(f.reads.length,0);
  assert.ok([...f.monitor.states.values()].every(s=>!s.user&&!s.ready));
});
test('developer connections use separate project databases and same uid never merges records',async()=>{
  const f=fixture();for(const cb of f.authCallbacks.values())cb(dev);await Promise.resolve();
  assert.equal(f.reads.length,3);assert.equal(new Set(f.reads.map(r=>r.db)).size,3);
  for(const [i,id] of ['small-mary','golden-poker-5pk','golden-poker-7pk'].entries()){
    f.listeners.find(l=>l.db===id&&l.path==='monitorPlayers').cb({key:'same-uid',val:()=>({credits:i+1})});
    assert.equal(f.monitor.states.get(id).players['same-uid'].credits,i+1);
  }
  assert.equal(f.listeners.some(l=>l.path.startsWith('accounts')||l.path.startsWith('players/')),false);
  f.monitor.close();assert.equal(f.listeners.filter(l=>l.active).length,0);
});
test('revoking a session clears data and ignores late callbacks from that project only',async()=>{
  const f=fixture();for(const cb of f.authCallbacks.values())cb(dev);await Promise.resolve();
  const old=f.listeners.find(l=>l.db==='small-mary'&&l.path==='monitorPlayers');old.cb({key:'a',val:()=>({credits:500})});
  f.authCallbacks.get('small-mary')(null);old.cb({key:'a',val:()=>({credits:999})});
  assert.deepEqual(Object.keys(f.monitor.states.get('small-mary').players),[]);
  assert.ok(f.monitor.states.get('golden-poker-5pk').user);
  assert.equal(f.listeners.filter(l=>l.db==='small-mary'&&l.active).length,0);
});
test('permission failure fails closed, erases cached monitor data and unsubscribes',async()=>{
  const f=fixture();f.authCallbacks.get('small-mary')(dev);await Promise.resolve();
  const old=f.listeners.find(l=>l.path==='monitorPlayers');old.cb({key:'a',val:()=>({credits:500})});old.error(new Error('permission-denied'));
  old.cb({key:'a',val:()=>({credits:999})});
  const s=f.monitor.states.get('small-mary');assert.equal(s.user,null);assert.equal(s.ready,false);assert.equal(Object.keys(s.players).length,0);assert.match(s.error,/權限/);
  assert.equal(f.listeners.filter(l=>l.active).length,0);
});
