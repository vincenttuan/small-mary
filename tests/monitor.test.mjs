import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCommand, RUN_MS } from '../server/engine.js';
import { planGift } from '../server/gifts.js';
import { planModeration, planAdminGrant, monitorProjection, newSources, addSourceEvent, validateAdminCommand } from '../server/monitor.js';
import { monitorRows, rankMonitorPlayers } from '../js/monitor-model.js';
import { createCommandConfirmation } from '../js/command-confirmation.js';
const user={uid:'player',email:'player@example.com',emailVerified:true,providerData:[{providerId:'google.com'}]};
const dev={...user,uid:'developer',email:'vincenttuan@gmail.com'};
const open=()=>applyCommand(null,{action:'open',args:{},requestId:'open_request_00001'},user,{now:1000}).record;
const mod=(extra={})=>({action:'moderate',requestId:'moderation_request_001',args:{targetUid:'player',suspended:true,expectedVersion:0,reason:'人工確認異常',...extra}});
const grant=(extra={})=>({action:'adminGrant',requestId:'admin_grant_request_01',args:{recipientUids:['player','other'],amount:150,reason:'活動獎勵',...extra}});
test('moderation requires verified developer, checks version, refuses self, and is replay safe',()=>{
  for(const actor of [user,{...dev,emailVerified:false},{...dev,providerData:[]}]) assert.throws(()=>planModeration(open(),mod(),actor,null,2000),e=>e.code==='permission-denied');
  assert.throws(()=>planModeration(open(),mod({targetUid:'developer'}),dev,null,2000));
  const original=open(),result=planModeration(original,mod(),dev,null,2000);
  assert.deepEqual(result.record.game,original.game);assert.equal(result.record.revision,1);assert.equal(result.record.moderation.suspended,true);
  assert.equal(planModeration(null,mod(),dev,result.receipt,3000).duplicate,true);
  assert.throws(()=>planModeration(result.record,mod(),dev,null,3000),e=>e.code==='revision-conflict');
  assert.throws(()=>planModeration(null,mod({reason:'改內容'}),dev,result.receipt,3000),e=>e.code==='already-exists');
  const resumed=planModeration(result.record,mod({suspended:false,expectedVersion:1}),dev,null,4000);
  assert.equal(resumed.record.moderation.suspended,false);
});
test('suspension blocks all game commands and both gift directions, preserving ongoing rounds',()=>{
  const current=open();current.moderation={suspended:true,reason:'暫停測試'};
  for(const [action,args] of [['open',{}],['playSelection',{bets:[1,0,0,0,0,0,0,0]}],['guess',{choice:'big'}],['collect',{}],['checkIn',{}],['sound',{enabled:true}]])assert.throws(()=>applyCommand(current,{action,args,revision:0,requestId:'blocked_request_001'},user,{now:3000}),e=>e.code==='permission-denied');
  const command={action:'gift',args:{recipientUid:'other',amount:50},revision:0,requestId:'gift_request_00001'};
  assert.throws(()=>planGift(current,open(),command,user,{},null,3000),e=>e.code==='permission-denied');
  assert.throws(()=>planGift(open(),current,command,user,{},null,3000),e=>e.code==='permission-denied');
});
test('admin grants validate amounts and targets, preserve game state, atomically plan the full batch',()=>{
  for(const amount of [0,-50,1,51,1001,1050,50.5,'50',NaN])assert.throws(()=>validateAdminCommand(grant({amount})));
  for(const recipientUids of [[],['player','player'],['a/b'],Array(501).fill('player')])assert.throws(()=>validateAdminCommand(grant({recipientUids})));
  assert.throws(()=>planAdminGrant({player:open(),other:open()},grant(),user,null,2000),e=>e.code==='permission-denied');
  const a=open(),b=open();b.game.bonus=30;b.game.guessBase=30;b.engine.lockedUntil=5000;
  const result=planAdminGrant({player:a,other:b},grant(),dev,null,2000);
  assert.equal(a.game.credits,500);assert.equal(b.game.credits,500);
  assert.equal(result.records.player.game.credits,650);assert.equal(result.records.other.game.bonus,30);
  assert.equal(result.records.other.engine.lockedUntil,5000);assert.equal(result.records.other.engine.giftRevision,1);assert.equal(result.receipt.total,300);
  assert.equal(planAdminGrant(null,grant(),dev,result.receipt,4000).duplicate,true);
  assert.throws(()=>planAdminGrant(null,grant({amount:200}),dev,result.receipt,4000),e=>e.code==='already-exists');
  b.moderation={suspended:true};assert.throws(()=>planAdminGrant({player:a,other:b},grant(),dev,null,2000));assert.equal(a.game.credits,500);
  assert.throws(()=>planAdminGrant({player:a},grant(),dev,null,2000));
});
test('sources distinguish own net play, gifts, daily, campaigns, developer and admin credits',()=>{
  let record=open();monitorProjection(record,{name:'玩家'},record.engine.lastEvent,user);
  let now=2000;
  function act(action,args={},draw=3){const applied=applyCommand(record,{action,args,requestId:'request_'+String(now).padStart(16,'0'),revision:record.revision},user,{now,draw,roundId:'round_request_00001'});record=applied.record;now+=RUN_MS;return monitorProjection(record,null,record.engine.lastEvent,user);}
  act('playSelection',{bets:[1,0,0,0,0,0,0,0]});let projected=act('collect');
  assert.equal(projected.sources.spent,5);assert.equal(projected.sources.collected,100);assert.equal(projected.sources.gameNet,95);assert.equal(projected.sources.unexplained,0);
  projected=act('checkIn');assert.equal(projected.sources.daily,150);assert.equal(projected.sources.unexplained,0);
  const g=planGift(record,open(),{action:'gift',args:{recipientUid:'other',amount:50},revision:record.revision,requestId:'gift_source_request01'},user,{},null,now);
  projected=monitorProjection(g.sender,null,g.sentEvent,user);assert.equal(projected.sources.sent,50);assert.equal(projected.sources.sentCount,1);assert.equal(projected.sources.unexplained,0);
  projected=monitorProjection(g.receiver,null,g.receivedEvent);assert.equal(projected.sources.received,50);assert.equal(projected.sources.receivedCount,1);assert.equal(projected.sources.unexplained,0);
  const granted=planAdminGrant({player:g.sender,other:g.receiver},grant(),dev,null,now+100);
  projected=monitorProjection(granted.records.player,null,granted.events.player);assert.equal(projected.sources.adminGranted,150);assert.equal(projected.sources.gameNet,95);assert.equal(projected.sources.unexplained,0);
  const campaign=open();campaign.rewards={campaign:{amount:200}};campaign.game.credits+=200;
  const s=addSourceEvent(newSources(campaign),{action:'admin-reopening-grant',before:{credits:500},after:{credits:700}});assert.equal(s.campaigns,200);assert.equal(s.gameNet,0);
});
test('monitor only exposes bounded events and labels accounting gaps without declaring cheating',()=>{
  const r=open();for(let i=0;i<30;i++)monitorProjection(r,null,{action:'sound',requestId:'event_'+i,at:2000+i,revision:i});
  const p=monitorProjection(r,null);assert.equal(p.events.length,20);assert.equal(p.risk.length,0);
  r.game.credits+=1;assert.match(monitorProjection(r,null).risk.join(' '),/未對帳/);
});
test('campaign before security baseline is already included; legacy grant preserves later migration',()=>{
  const r=open();r.engine.baseline={credits:700,at:3000,legacy:true};r.game.credits=700;r.rewards={old:{amount:200,at:2000}};
  assert.equal(monitorProjection(r,null).sources.unexplained,0);assert.equal(newSources(r).campaigns,0);
  const legacy=open();delete legacy.engine;legacy.game.credits=700;legacy.rewards={old:{amount:200,at:2000}};
  legacy.monitorMeta={accountingBaseline:{credits:500,at:0,legacy:true}};monitorProjection(legacy,null);
  const issued=planAdminGrant({player:legacy},grant({recipientUids:['player']}),dev,null,4000).records.player;
  assert.equal(issued.engine,undefined);assert.equal(issued.game.credits,850);
  const projected=monitorProjection(issued,null,{action:'admin-grant',requestId:'grant_001',at:4000,before:{credits:700},after:{credits:850},result:{amount:150}});
  assert.equal(projected.sources.unexplained,0);
  const opened=applyCommand(issued,{action:'open',args:{},requestId:'legacy_open_request_01'},user,{now:5000}).record;
  assert.equal(monitorProjection(opened,null,opened.engine.lastEvent,user).sources.unexplained,0);
  assert.equal(planModeration(legacy,mod(),dev,null,4000).record.moderation.suspended,true);
});
test('admin credit during Run preserves immediate committed receipt confirmation',async()=>{
  const run={action:'playSelection',args:{bets:[1,0,0,0,0,0,0,0]},requestId:'inflight_run_request01',revision:0};
  const r=applyCommand(open(),run,user,{now:2000,draw:3,roundId:'inflight_round_0001'}).record;
  const credited=planAdminGrant({player:r},grant({recipientUids:['player']}),dev,null,2100).records.player;
  const gate=createCommandConfirmation();gate.observe(credited);const reply=await gate.confirm(run,()=>new Promise(()=>{}));
  assert.equal(reply.onlyIncomingGifts,true);assert.equal(reply.state.credits,645);assert.equal(reply.state.bonus,100);assert.equal(reply.result.win,100);
});
test('online-first ordering, competition ranks, expired rejection alerts and legitimate large bonuses',()=>{
  const p={a:{credits:500,lastActivity:100,bonus:999999},b:{credits:400,lastActivity:200},c:{credits:400,lastActivity:300},d:{credits:100,lastActivity:400}};
  const rows=monitorRows(p,{d:{0:{at:500,visibility:'visible',bets:'0,0,0,0,0,0,0,0'}}},{a:{count:9,lastAt:1,code:'failed-precondition'}},4000000);
  assert.equal(rows[0].uid,'d');assert.deepEqual(Object.fromEntries(rows.map(p=>[p.uid,p.rank])),{d:4,c:2,b:2,a:1});assert.equal(rows.find(p=>p.uid==='a').risks.length,0);
});


test('cached rank hash preserves competition ranks through presence-only updates at scale',()=>{
  const players=Object.fromEntries(Array.from({length:2000},(_,i)=>['player_'+i,{credits:Math.floor(i/2),lastActivity:i}]));
  const ranks=rankMonitorPlayers(players);
  assert.equal(ranks.size,2000);assert.equal(ranks.get('player_1999'),1);assert.equal(ranks.get('player_1998'),1);assert.equal(ranks.get('player_1997'),3);
  const first=monitorRows(players,{}, {},5000,ranks);
  const changed=monitorRows(players,{player_0:{0:{at:5001},1:{at:5002}}},{},5003,ranks);
  assert.equal(changed[0].uid,'player_0');assert.equal(changed[0].preview.at,5002);
  assert.deepEqual(new Map(first.map(row=>[row.uid,row.rank])),new Map(changed.map(row=>[row.uid,row.rank])));
});
