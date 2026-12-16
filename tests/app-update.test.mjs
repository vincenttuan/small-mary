import test from 'node:test';
import assert from 'node:assert/strict';
import { createUpdateController } from '../js/app-update.js';
const current='1111111111111111', latest={build:'2222222222222222',version:'1.3.0'};
function fixture(options={}) {
  const navigations=[],messages=[],storage=options.storage||new Map(); let safe=false,visible=true,time=10000,calls=0;
  const controller=createUpdateController({current,href:'https://example.com/game/player.html?openExternalBrowser=1#play',
    fetchLatest:async()=>{calls++;return options.latest??latest;},
    navigate:url=>navigations.push(url),notice:text=>messages.push(text),
    storage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)},
    canReload:()=>safe,visible:()=>visible,now:()=>time,...options,
    storage: storage instanceof Map ? {getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)} : storage});
  return {controller,navigations,messages,storage,calls:()=>calls,safe:()=>{safe=true;},hide:()=>{visible=false;},advance:ms=>{time+=ms;}};
}
test('stale HTML redirects before startup and preserves external browser parameters',async()=>{
  const f=fixture();assert.equal(await f.controller.check({startup:true}),true);
  const url=new URL(f.navigations[0]);assert.equal(url.searchParams.get('release'),latest.build);
  assert.equal(url.searchParams.get('openExternalBrowser'),'1');assert.equal(url.hash,'#play');assert.equal(url.searchParams.get('_fresh'),'10000');
  await f.controller.check();f.controller.flush();assert.equal(f.navigations.length,1);
});
test('in-progress gameplay waits until the registered safe state without another network call',async()=>{
  const f=fixture();await f.controller.check();assert.equal(f.navigations.length,0);
  assert.match(f.messages.at(-1),/完成本局/);f.safe();assert.equal(f.controller.flush(),true);
  assert.equal(f.navigations.length,1);assert.equal(f.calls(),1);
});
test('current, malformed and offline versions do not reload or interrupt gameplay',async()=>{
  for(const value of [{...latest,build:current},{build:'https://evil.test',version:'1.3.0'},{...latest,version:'<script>'}]){
    const f=fixture({latest:value});assert.equal(await f.controller.check({startup:true}),false);assert.equal(f.navigations.length,0);
  }
  const f=fixture({fetchLatest:async()=>{throw new Error('offline');}});assert.equal(await f.controller.check({startup:true}),false);assert.equal(f.messages.length,0);
});
test('hidden pages defer checks and simultaneous events share a single request',async()=>{
  const hidden=fixture();hidden.hide();await hidden.controller.check({startup:true});assert.equal(hidden.calls(),0);
  let resolve,calls=0;const response=new Promise(r=>{resolve=r;});
  const f=fixture({fetchLatest:()=>{calls++;return response;}});
  const a=f.controller.check(),b=f.controller.check();resolve(latest);await Promise.all([a,b]);assert.equal(calls,1);
});
test('a stale CDN response cannot create an infinite reload loop; later retry is allowed',async()=>{
  const storage=new Map();
  for(let i=0;i<2;i++)assert.equal(await fixture({storage}).controller.check({startup:true}),true);
  const blocked=fixture({storage});assert.equal(await blocked.controller.check({startup:true}),false);assert.match(blocked.messages.at(-1),/正在發布/);
  blocked.advance(600001);blocked.safe();assert.equal(blocked.controller.flush(),true);
});
test('blocked browser storage does not stop update and navigation stays on the game origin',async()=>{
  const f=fixture({storage:{getItem(){throw Error();},setItem(){throw Error();}},latest:{...latest,url:'https://evil.test'}});
  assert.equal(await f.controller.check({startup:true}),true);assert.equal(new URL(f.navigations[0]).origin,'https://example.com');
});
