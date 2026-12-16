import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
const source=(await readFile(new URL('../js/presence.js',import.meta.url),'utf8')).replace('export function','function');
test('simultaneous tabs reserve different slots, click previews coalesce and closing one preserves the other',async()=>{
  const data=new Map(),timers=new Map(),callbacks=[],disconnects=new Map();let id=0,timerId=0,writes=0;
  const doc={hidden:false,addEventListener(){},removeEventListener(){}};
  const sdk={ref:(_,p)=>p,serverTimestamp:()=>1000,
    get:async()=>({val:()=>({})}),
    onValue:(p,fn)=>{callbacks.push(fn);return()=>{};},
    runTransaction:async(p,fn)=>{const next=fn(data.get(p)||null);if(next===undefined)return{committed:false};data.set(p,next);return{committed:true};},
    onDisconnect:p=>({remove:async()=>disconnects.set(p,true),cancel:async()=>disconnects.delete(p)}),
    set:async(p,v)=>{writes++;data.set(p,v);},remove:async p=>data.delete(p),
  };
  const context=vm.createContext({document:doc,crypto:{randomUUID:()=>`synthetic_presence_${++id}`},Date,
    setTimeout:fn=>{const id=++timerId;timers.set(id,fn);return id;},clearTimeout:id=>timers.delete(id)});
  vm.runInContext(source+'\nglobalThis.create=createPresence;',context);
  const a=context.create(sdk,{},'player'),b=context.create(sdk,{},'player');
  await Promise.all(callbacks.map(fn=>fn({val:()=>true})));
  assert.equal(data.size,2);assert.equal(new Set([...data.values()].map(x=>x.session)).size,2);assert.equal(disconnects.size,2);
  for(let i=1;i<=30;i++)a.preview([i,0,0,0,0,0,0,0]);
  assert.equal(writes,0);
  for(const fn of [...timers.values()])await fn();timers.clear();
  assert.equal(writes,1);assert.ok([...data.values()].some(v=>v.bets==='30,0,0,0,0,0,0,0'));
  a.close();assert.equal(data.size,1);b.close();assert.equal(data.size,0);
});
