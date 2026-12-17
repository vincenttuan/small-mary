// Local-only synthetic UI preview. No Google login, real players or writes.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=path.resolve(fileURLToPath(new URL('../',import.meta.url)));
const fixture={serviceStatus:{gameEnabled:true,monitorEnabled:true},presence:{demoA:{0:{at:Date.now(),bets:'1,0,0,0,0,0,1,0',visibility:'visible'}}},monitorAlerts:{},monitorPlayers:{}};
for(const [uid,name,credits] of [['demoA','小蘋果',1250],['demoB','復古玩家',900],['demoC','星星同學',900],['demoD','離線玩家',0]]) {
  const event={action:'gift-receive',requestId:'synthetic_gift_001',at:Date.now()-60000,revision:2,before:{credits:credits-150,bonus:0},after:{credits,bonus:0},result:{amount:150,senderName:'測試朋友',senderUid:'fixture-friend'}};
  fixture.monitorPlayers[uid]={name,credits,bonus:0,bets:[0,0,0,0,0,0,0,0],lastActivity:event.at,revision:2,events:[event],latest:event,
    sources:{baseline:500,gameNet:credits-650,collected:credits-645,spent:5,received:150,receivedCount:1,sent:0,sentCount:0,daily:0,adminGranted:0,unexplained:0},moderation:{suspended:uid==='demoD',version:0,reason:'合成測試'},risk:uid==='demoC'?['測試提示：需人工查證']:[]};
  fixture['auditEvents/'+uid]={synthetic_gift_001:event};fixture['monitorTransfers/'+uid]={synthetic_gift_001:event};
}
for(let i=0;i<Number(process.env.PREVIEW_PLAYERS||0);i++)fixture.monitorPlayers['synthetic_'+i]={...fixture.monitorPlayers.demoB,name:'合成玩家 '+i,credits:i,lastActivity:i};
const mocks={
 'firebase-app.js':'export function initializeApp(){}',
 'firebase-auth.js':`export function getAuth(){};export const browserLocalPersistence={};export async function setPersistence(){};export function onAuthStateChanged(a,fn){queueMicrotask(()=>fn({uid:'fixture-admin',email:'vincenttuan@gmail.com',emailVerified:true,providerData:[{providerId:'google.com'}]}));}export async function signOut(){location.reload();}`,
 'firebase-database.js':`const data=${JSON.stringify(fixture)};const snap=(v)=>({val:()=>v,exists:()=>v!=null,forEach:fn=>Object.entries(v||{}).forEach(([key,value])=>fn({key,val:()=>value}))});export function getDatabase(){};export const ref=(db,p)=>p;export const query=(p)=>p;export function orderByChild(){};export function limitToLast(){};export function endBefore(){};export const get=async p=>snap(data[p]);export function onChildAdded(p,fn){queueMicrotask(()=>Object.entries(data[p]||{}).forEach(([key,value])=>fn({key,val:()=>value})));return ()=>{};}export function onChildChanged(){return ()=>{};}export function onChildRemoved(){return ()=>{};}export function onValue(p,fn){queueMicrotask(()=>fn(snap(p==='.info/connected'?true:p==='.info/serverTimeOffset'?0:data[p])));return ()=>{};}`,
};
http.createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://localhost');let data,type='text/javascript; charset=utf-8';
  if(url.pathname==='/backend-source.html'){
    const source=await readFile(path.join(root,'apps-script/Code.gs'),'utf8');
    data='<!doctype html><meta charset="utf-8"><title>Backend source preview</title><pre id="source">'+source.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')+'</pre>';type='text/html; charset=utf-8';
  }else if(url.pathname.startsWith('/mock/'))data=mocks[url.pathname.slice(6)];
  else {const file=path.resolve(root,'.'+(url.pathname==='/'?'/monitor.html':url.pathname));if(!file.startsWith(root+path.sep))throw Error();data=await readFile(file);type=file.endsWith('.html')?'text/html; charset=utf-8':file.endsWith('.css')?'text/css':'text/javascript; charset=utf-8';if(url.pathname==='/js/monitor.js')data=data.toString().replace('https://www.gstatic.com/firebasejs/13.5.0/','/mock/');if(file.endsWith('monitor.html'))data=data.toString().replace('SMALL MARY · CONTROL ROOM','LOCAL SYNTHETIC PREVIEW · NO LIVE WRITES');}
  res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store'});res.end(data);
 }catch{res.writeHead(404);res.end();}
}).listen(4177,'127.0.0.1',()=>console.log('Synthetic monitoring UI: http://127.0.0.1:4177/monitor.html'));
