import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const full=await readFile(new URL('../js/monitor.js',import.meta.url),'utf8');
const source=full.slice(full.indexOf('async function executeAdmin('),full.indexOf('async function submitAdmin('));
const command={action:'adminGrant',requestId:'synthetic_admin_request'};
const quota=Object.assign(new Error('quota'),{code:'resource-exhausted',reason:'google-urlfetch-daily'});
function fixture({known=false,transport=async()=>{throw quota;}}={}){
  let next,posts=0;const receipt={total:150};
  const context=vm.createContext({setTimeout,clearTimeout,caps:()=>({grants:true}),isDeveloper:()=>true,
    user:{getIdToken:async()=> 'synthetic'},connected:true,generation:1,status:{apiUrl:'https://script.google.com/macros/s/test/exec'},
    db:{},dbSdk:{ref:(_,path)=>path,onValue:(_,callback)=>{next=callback;if(known)callback({exists:()=>true,val:()=>receipt});return ()=>{};}},
    sendBackend:options=>{posts++;return transport(options);}});
  vm.runInContext(source,context);
  return {run:()=>context.executeAdmin(command),emit:exists=>next({exists:()=>exists,val:()=>receipt}),posts:()=>posts,receipt};
}
test('known administrator receipt skips the POST even during quota backoff',async()=>{
  const f=fixture({known:true});assert.equal(await f.run(),f.receipt);assert.equal(f.posts(),0);
});
test('quota-blocked admin can finish from a late authoritative receipt',async()=>{
  const f=fixture();const result=f.run();await new Promise(resolve=>setImmediate(resolve));f.emit(true);
  assert.equal(await result,f.receipt);assert.equal(f.posts(),1);
});
test('quota and confirmed absent admin receipt preserve the typed error for original-ID retry',async()=>{
  const f=fixture();const result=f.run();const failed=assert.rejects(result,{code:'resource-exhausted',reason:'google-urlfetch-daily'});
  await new Promise(resolve=>setImmediate(resolve));f.emit(false);await failed;
});
