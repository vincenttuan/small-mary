import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCommand } from '../server/engine.js';
import { planGift, publicPlayer, searchGiftPlayers } from '../server/gifts.js';
import { createCommandConfirmation } from '../js/command-confirmation.js';

const user = { uid: 'sender', displayName: '送分朋友', email: 'sender@example.com', emailVerified: true, providerData: [{ providerId: 'google.com' }] };
const open = () => applyCommand(null, { action:'open', args:{}, requestId:'open_request_000001' }, user, { now:1000 }).record;
const command = (args = {}, revision = 0) => ({ action:'gift', args:{recipientUid:'receiver', amount:150, ...args}, revision, requestId:'gift_request_000001' });
const gift = (s = open(), r = open(), c = command(), u = user, ledger = null) => planGift(s,r,c,u,{name:'收分朋友'},ledger,2000);
test('gift conserves total points, updates both revisions and preserves remainder', () => {
  const s = open(); s.game.credits = 525;
  const g = gift(s,open(),command({amount:500}));
  assert.equal(g.sender.game.credits,25); assert.equal(g.receiver.game.credits,1000);
  assert.equal(g.sender.revision,1); assert.equal(g.receiver.revision,1);
  assert.equal(g.receiver.engine.giftRevision,1);
  assert.equal(g.sender.giftReceipts[g.result.id].direction,'sent');
  assert.equal(g.receiver.giftReceipts[g.result.id].direction,'received');
  assert.equal(s.game.credits,525);
  assert.equal(gift(open(),open(),command({amount:500})).sender.game.credits,0);
});
test('invalid amounts, self, injected identifiers and extra arguments fail closed', () => {
  for (const amount of [0,-50,1,49,51,50.5,'50',NaN,Infinity,Number.MAX_SAFE_INTEGER+1,550]) assert.throws(() => gift(open(),open(),command({amount})));
  for (const recipientUid of ['sender','../victim','victim/credits','',null]) assert.throws(() => gift(open(),open(),command({recipientUid})));
  assert.throws(() => gift(open(),open(),command({credits:9999})));
  assert.throws(() => gift(open(),open(),command({},1)), e=>e.code==='revision-conflict');
  assert.throws(() => gift(open(),null));
  assert.throws(() => gift(open(),{...open(),engine:{version:1}}));
});
test('developer can gift with the same limits, atomic debit and permanent replay protection', () => {
  const developer={...user,email:'vincenttuan@gmail.com'};
  const c=command({amount:500}), g=gift(open(),open(),c,developer);
  assert.equal(g.sender.game.credits,0); assert.equal(g.receiver.game.credits,1000);
  assert.equal(gift(g.sender,null,c,developer,g.ledger).duplicate,true);
  assert.throws(()=>gift(open(),open(),command({amount:550}),developer),/不足/);
  assert.throws(()=>gift(open(),open(),command({amount:51}),developer),e=>e.code==='invalid-argument');
  assert.throws(()=>gift(open(),open(),command({},1),developer),e=>e.code==='revision-conflict');
});
test('sender must be idle and cannot send pending, reserved, locked or bonus points', () => {
  for (const action of ['bet','playSelection','spinSelection']) {
    const args = action==='bet' ? {index:0} : {bets:[1,0,0,0,0,0,0,0]};
    const s=applyCommand(open(),{action,args,revision:0,requestId:'sender_action_0001'},user,{now:1200,draw:3,roundId:'server_round_00001'}).record;
    assert.throws(()=>gift(s,open(),command({},1)));
  }
  const s=open(); s.engine.lastActionAt=1999; assert.throws(()=>gift(s),e=>e.code==='resource-exhausted');
  const r=open(); r.game.credits=Number.MAX_SAFE_INTEGER; assert.throws(()=>gift(open(),r));
});
test('incoming gift preserves in-flight run, bonus, cooldown and original command confirmation', async () => {
  for (const action of ['playSelection','spinSelection']) {
    const run={action,args:{bets:[1,0,0,0,0,0,0,0]},revision:0,requestId:'receiver_run_00001'};
    const r=applyCommand(open(),run,user,{now:1200,draw:3,roundId:'server_round_00001'}).record;
    const g=gift(open(),r);
    assert.deepEqual(g.receiver.game,{...r.game,credits:r.game.credits+150});
    assert.equal(g.receiver.engine.lockedUntil,r.engine.lockedUntil);
    assert.deepEqual(g.receiver.engine.receipts,r.engine.receipts);
    const gate=createCommandConfirmation(); gate.observe(g.receiver);
    const reply=await gate.confirm(run,()=>new Promise(()=>{}));
    assert.equal(reply.onlyIncomingGifts,true); assert.equal(reply.revision,2);
    const newer=applyCommand(g.receiver,{action:'sound',args:{enabled:false},revision:2,requestId:'receiver_sound_001'},user,{now:2200}).record;
    gate.observe(newer);
    assert.equal((await gate.confirm(run,()=>new Promise(()=>{}))).onlyIncomingGifts,false);
  }
});
test('permanent ledger prevents retries after receipt eviction and rejects changed requests', () => {
  const g=gift(); const later=structuredClone(g.sender); later.engine.receipts={}; later.revision=100;
  assert.equal(gift(later,null,command(),user,g.ledger).duplicate,true);
  assert.equal(later.game.credits,350);
  for (const args of [{amount:200},{recipientUid:'another'}]) assert.throws(()=>gift(later,null,command(args),user,g.ledger),e=>e.code==='already-exists');
  assert.throws(()=>gift(g.sender,open(),{...command(),requestId:'another_request_01'}),e=>e.code==='revision-conflict');
});
test('multiple incoming gifts remain confirmed and histories stay bounded', () => {
  let receiver=open();
  for(let i=0;i<25;i++) receiver=planGift(open(),receiver,command(),{...user,uid:'sender'+i},{name:'收分朋友'},null,2000+i).receiver;
  assert.equal(receiver.game.credits,4250); assert.equal(receiver.revision,25); assert.equal(Object.keys(receiver.giftReceipts).length,20);
});
test('search covers beyond top 100, normalizes keywords and returns only public profiles', () => {
  const profiles=Array.from({length:125},(_,i)=>publicPlayer('uid'+i,{name:'玩家'+i,email:'secret@example.com',credits:500}));
  assert.equal(searchGiftPlayers(profiles,'玩家124',0,'uid0').players[0].uid,'uid124');
  assert.equal(searchGiftPlayers(profiles,'ＵＩＤ１２４',0,'uid0').players[0].uid,'uid124');
  const page=searchGiftPlayers(profiles,'',0,'uid0'); assert.equal(page.players.length,20); assert.equal(page.hasMore,true);
  assert.equal(new Set([...page.players,...searchGiftPlayers(profiles,'',20,'uid0').players].map(p=>p.uid)).size,40);
  assert.deepEqual(Object.keys(page.players[0]).sort(),['name','photoURL','uid']);
  assert.equal(publicPlayer('uid',null).name,'玩家');
  assert.equal(publicPlayer('uid',{name:'secret@example.com',photoURL:'javascript:alert(1)'}).photoURL,'');
});
