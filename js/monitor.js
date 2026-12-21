import { mountPokerRates } from './poker-rates.js?v=0caebdd6066d0c2d';
import { sendBackend } from './backend-transport.js?v=0caebdd6066d0c2d';
import { mountQuotaMonitor } from './quota-monitor.js?v=0caebdd6066d0c2d';
import { createUsageNotice } from './arcade-usage.js?v=0caebdd6066d0c2d';
import { createArcadeAuth, ARCADE_GAMES } from './arcade-auth.js?v=0caebdd6066d0c2d';
import { createMonitorConnections, monitorCapabilities, pendingAdminKey } from './monitor-connections.js?v=0caebdd6066d0c2d';
import { gameMonitorRows, gameBetLabel, gameResultLabel, pokerHistory } from './monitor-games.js?v=0caebdd6066d0c2d';
import { isDeveloper } from './account-state.js?v=0caebdd6066d0c2d';
import { googleAvatar } from './leaderboard.js?v=0caebdd6066d0c2d';
import { rankMonitorPlayers, actionNames } from './monitor-model.js?v=0caebdd6066d0c2d';
import { registerUpdateGuard } from './app-update.js?v=0caebdd6066d0c2d';
actionNames['admin-grant']='後台發放';
Object.assign(actionNames,{init:'初始化存檔',load:'載入存檔',deal:'發牌押注',draw:'換牌結算',advance:'加注／繼續',double:'進入比大小',daily:'每日領取','poker-result':'本局結果'});

const $ = id => document.getElementById(id), number = n => Number(n || 0).toLocaleString('zh-TW');
const date = n => n ? new Date(n).toLocaleString('zh-TW',{timeZone:'Asia/Taipei',hour12:false}) : '—';
function el(tag, text, className) { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if(className) node.className=className; return node; }
function button(text, action) { const b=el('button',text); b.type='button'; b.addEventListener('click',action); return b; }
let busy=false, loginBusy=false;
let rowsByUid=new Map(), rowNodes=new Map(), ranks=null, feedDirty=true;
const sdk='https://www.gstatic.com/firebasejs/13.5.0/';
const [appSdk, authSdk, dbSdk]=await Promise.all(['firebase-app.js','firebase-auth.js','firebase-database.js'].map(f=>import(sdk+f)));
const arcade=await createArcadeAuth({appSdk,authSdk,gameId:'small-mary',migrateLegacyDefault:false});
let activeGame='small-mary', db, monitor, activeEpoch=-1;
const title=()=>ARCADE_GAMES.find(g=>g.id===activeGame).title;
const caps=()=>monitorCapabilities(activeGame,status);
const betLabel=(value,total)=>gameBetLabel(activeGame,value,total);
const resultLabel=event=>gameResultLabel(activeGame,event);
let user=null, generation=0, watches=[], players=Object.create(null), presence=Object.create(null), alerts=Object.create(null), rows=[], status=null, connected=false, offset=0, page=0;
let usageNotice={observe(){},refresh(){}};
const pokerRates=mountPokerRates({root:$('poker-rates'),dialog:$('poker-rate-dialog'),getSession:()=>{
  if(activeGame!=='golden-poker-7pk'||!isDeveloper(user))return null;
  const state=monitor?.states.get(activeGame);
  const endpoint=status?.apiUrl;
  return {game:activeGame,user,generation,endpoint,config:status?.dealRates,
    ready:!!(state?.ready&&state.user===user&&connected&&!loginBusy&&!busy&&/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(endpoint||''))};
},request:(s,command,isCurrent)=>sendBackend({endpoint:s.endpoint,command,getToken:()=>s.user.getIdToken(),isCurrent,
  onUsage:usage=>usageNotice.observe(usage),timeoutMs:30000})});
registerUpdateGuard(()=>!pokerRates.busy&&!busy&&!loginBusy&&!document.querySelector('dialog[open]'));
const quotaPanel=mountQuotaMonitor({container:$('quota-panel'),button:$('quota-refresh'),getSession:()=>{
  const s=monitor?.states.get('small-mary');
  if(!s||!isDeveloper(s.user))return null;
  return {user:s.user,epoch:s.epoch,connected:s.connected,
    endpoint:/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(s.status?.apiUrl||'')?s.status.apiUrl:null};
},request:(s,isCurrent)=>sendBackend({endpoint:s.endpoint,command:{action:'quotaStatus'},getToken:()=>s.user.getIdToken(),
  isCurrent,onUsage:value=>{if(activeGame==='small-mary')return usageNotice.observe(value);},timeoutMs:20000})});
try{usageNotice=createUsageNotice({container:$('usage-notice'),gameId:'small-mary',getAccountKey:()=>user?.providerData?.find(p=>p.providerId==='google.com')?.uid||null});}catch{/* advisory only */}
let selectedUid=null, selected=new Set(), detailVersion='', historyStop=null, historyMode='auditEvents', historyCursor=null, historyGeneration=0;
let moderationTarget=null, grantTargets=[], pendingCommand=null, messageTimer, renderQueued=false;
function savePending(){try{const key=pendingAdminKey(activeGame,user.uid);pendingCommand?sessionStorage.setItem(key,JSON.stringify(pendingCommand)):sessionStorage.removeItem(key);}catch{}}
function restorePendingDialog(){
  if(!pendingCommand||document.querySelector('dialog[open]'))return;
  const c=pendingCommand,a=c.args;
  if(c.action==='adminGrant'){
    grantTargets=a.recipientUids.map(uid=>rowsByUid.get(uid)||{uid,name:uid});
    $('grant-recipients').replaceChildren(...grantTargets.map(p=>el('p',p.name+' · '+p.uid)));
    $('grant-amount').value=String(a.amount);$('grant-reason').value=a.reason;grantTotal();$('grant-dialog').showModal();
  }else{
    moderationTarget=rowsByUid.get(a.targetUid)||{uid:a.targetUid};
    $('moderation-title').textContent='確認先前的帳號管理操作';$('moderation-impact').textContent=a.targetUid;
    $('reason').value=a.reason;$('moderation-dialog').showModal();
  }
  const kind=c.action==='adminGrant'?'grant':'moderation';
  $(kind+'-status').textContent='上一筆操作尚未確認，按確認會查詢並重試同一編號，不會重複入帳。';
  $(kind+'-form').querySelectorAll('input,select,textarea').forEach(e=>e.disabled=true);$('cancel-'+kind).disabled=true;
}
function notice(text,persistent=false) { clearTimeout(messageTimer); $('message').textContent=text; $('message').hidden=!text; if(text&&!persistent) messageTimer=setTimeout(()=>$('message').hidden=true,8000); }
function scheduleRender() { if(renderQueued||document.hidden)return; renderQueued=true; setTimeout(()=>{renderQueued=false;if(!document.hidden)render();},250); }
document.addEventListener('visibilitychange',()=>{if(!document.hidden)scheduleRender();});
function avatar(p) { const url=googleAvatar(p.photoURL); if(!url)return el('span',(p.name||'玩').slice(0,1),'avatar'); const img=el('img');img.src=url;img.alt='';img.className='avatar';img.referrerPolicy='no-referrer';img.loading='lazy';return img; }
function selectionUI() { $('selection-count').textContent=`已選 ${selected.size} 位`; $('grant-selected').disabled=!selected.size||busy||!connected; }
function risks(p) { return p.risks.length ? p.risks.join('；') : '未觸發提示（非無作弊保證）'; }
function eventNode(event,name='') {
  const li=el('li'); li.append(el('time',date(event.at)),el('strong',`${name ? name+' · ' : ''}${actionNames[event.action]||event.action}${event.refill?' · 開發者補分':''}`));
  const r=event.result||{};
  if(event.action==='gift-send'||event.action==='gift-receive') li.append(el('p',`${event.action==='gift-send'?'送給 '+r.recipientName+' ['+r.recipientUid+']':'來自 '+r.senderName+' ['+r.senderUid+']'} · ${number(r.amount)} 分`));
  else if(event.action==='admin-grant') li.append(el('p',`後台發放 +${number(r.amount)} 分 · 原因：${event.reason} · 操作者：${event.actorUid}`));
  else if(event.reason) li.append(el('p',`原因：${event.reason} · 操作者：${event.actorUid}`));
  else if(['guess','playSelection','spinSelection','continuePlay','settle','deal','draw','advance','poker-result'].includes(event.action)) li.append(el('p',resultLabel(event)+(activeGame==='small-mary'||Number.isFinite(event.bet)?' · '+betLabel(activeGame==='small-mary'?event.bets:event.bet,event.totalBet):'')));
  if(event.before&&event.after) li.append(el('p',`Credits ${number(event.before.credits)} → ${number(event.after.credits)} · Bonus ${number(event.before.bonus)} → ${number(event.after.bonus)}`));
  if(event.requestId) li.append(el('p',`紀錄：${event.requestId}`,'uid'));
  return li;
}
function render() {
  renderGames();
  if(!user)return;
  ranks ||= rankMonitorPlayers(players);
  rows=gameMonitorRows(activeGame,players,presence,alerts,Date.now()+offset,ranks);
  rowsByUid=new Map(rows.map(p=>[p.uid,p]));
  $('online-count').textContent=rows.filter(p=>p.online).length;
  $('playing-count').textContent=rows.filter(p=>p.running&&!p.moderation?.suspended).length;
  $('risk-count').textContent=rows.filter(p=>p.risks.length).length;
  $('suspended-count').textContent=caps().moderation?rows.filter(p=>p.moderation?.suspended).length:'—';
  $('total').textContent=`${rows.length} 位玩家`;
  const term=$('search').value.normalize('NFKC').trim().toLowerCase(), filter=$('filter').value;
  const found=rows.filter(p=>(!term||(p.name+' '+p.uid).normalize('NFKC').toLowerCase().includes(term))&&
    (filter==='all'||filter==='online'&&p.online||filter==='offline'&&!p.online||filter==='risk'&&p.risks.length||filter==='suspended'&&p.moderation?.suspended));
  page=Math.min(page,Math.max(0,Math.ceil(found.length/50)-1));
  const body=document.createDocumentFragment(), nextNodes=new Map();
  for(const p of found.slice(page*50,page*50+50)) {
    const signature=JSON.stringify([p,selected.has(p.uid)]);
    const cached=rowNodes.get(p.uid);
    if(cached?.signature===signature){body.append(cached.node);nextNodes.set(p.uid,cached);continue;}
    const tr=el('tr'); tr.dataset.uid=p.uid;
    const identity=el('td'), person=el('div',undefined,'person'), pick=el('input');pick.type='checkbox';pick.checked=selected.has(p.uid);pick.disabled=!!p.moderation?.suspended;pick.setAttribute('aria-label','選取 '+p.name);pick.className='pick';
    pick.onchange=()=>{pick.checked?selected.add(p.uid):selected.delete(p.uid);selectionUI();};
    pick.hidden=!caps().grants;
    person.append(pick,avatar(p),button(p.name||'玩家',()=>openDetail(p.uid)));identity.append(person,el('p',`${p.online?'● 在線':'○ 離線'} · ${p.status}`,p.online?'online':''),el('p',`最後操作 ${date(p.lastActivity)}`));
    const money=el('td');money.append(el('strong',number(p.credits)),el('p','Bonus '+number(p.bonus)));
    const round=el('td');round.append(el('span',(activeGame==='small-mary'?'':'最近結算：')+resultLabel(p.lastRound)),el('p','已提交：'+betLabel(activeGame==='small-mary'?(p.lastRound?.bets||p.bets):p.bet,p.totalBet)));
    if(activeGame!=='small-mary'&&p.lastRound?.at)round.append(el('p',date(p.lastRound.at)));
    if(p.preview?.visibility==='visible'&&typeof p.preview.bets==='string')round.append(el('p','選擇中（未送出）：'+betLabel(p.preview.bets.split(',').map(Number))));
    const gifts=el('td');gifts.append(el('span',`送 ${number(p.sources?.sentCount)} 次／${number(p.sources?.sent)} 分`),el('p',`收 ${number(p.sources?.receivedCount)} 次／${number(p.sources?.received)} 分`),el('p',`後台 +${number(p.sources?.adminGranted)} 分`));
    if(!caps().transfers)gifts.replaceChildren(el('span','未提供轉分功能'),el('p',p.source==='legacy-unverified'?'舊版來源待查證':'安全後端計分'));
    const risk=el('td');risk.append(el('span',p.moderation?.suspended?'已暫停':p.risks.length?'需查證':'未觸發提示',p.risks.length?'warning':''),el('p',p.risks[0]|| (p.developer?'開發者測試帳號':'')),button(caps().moderation?'查看／管理':'查看紀錄',()=>openDetail(p.uid)));
    const prior=cached?.node;if(prior&&prior.dataset.revision!==String(p.revision))tr.classList.add('changed');tr.dataset.revision=p.revision;
    tr.append(identity,money,round,el('td','#'+p.rank),gifts,risk);body.append(tr);nextNodes.set(p.uid,{signature,node:tr});
  }
  if(!found.length){const tr=el('tr'),td=el('td','沒有符合條件的玩家');td.colSpan=6;tr.append(td);body.append(tr);}
  rowNodes=nextNodes;$('players').replaceChildren(body);$('previous').disabled=!page;$('next').disabled=(page+1)*50>=found.length;
  $('page-label').textContent=`${page+1} / ${Math.max(1,Math.ceil(found.length/50))}`;selectionUI();
  $('grant-online').disabled=busy||!connected||!rows.some(p=>p.online&&!p.moderation?.suspended);
  $('grant-all').disabled=busy||!connected||!rows.some(p=>!p.moderation?.suspended);
  if(feedDirty){feedDirty=false;const feed=rows.flatMap(p=>(activeGame==='small-mary'?(p.events||[]):p.lastRound?[p.lastRound]:[]).map(e=>({...e,name:p.name}))).sort((a,b)=>b.at-a.at).slice(0,30);
  $('feed').replaceChildren(...feed.map(e=>eventNode(e,e.name)));}
  renderDetail();
  restorePendingDialog();
}
function renderDetail() {
  const p=rowsByUid.get(selectedUid);if(!p)return;
  const signature=JSON.stringify(p);if(detailVersion===signature)return;detailVersion=signature;
  $('detail-title').textContent=title()+' · '+(p.name||'玩家');const content=$('detail-content'),parts=[];
  parts.push(el('p',p.uid,'uid'),el('p',`${p.online?'● 在線':'○ 離線'} · ${p.status}`));
  const grid=el('div',undefined,'detail-grid');for(const [label,value] of [['Credits',p.credits],['Bonus（尚未收分）',p.bonus],['排名',p.rank],['最後分數版本',p.revision]]){const cell=el('article',label);cell.append(el('strong',number(value)));grid.append(cell);}parts.push(grid);
  const source=el('section',undefined,'detail-section');source.append(el('h3','分數從哪裡來'),el('p','以下為累計來源與流向；已花掉的分數不會被假定屬於某一來源。'));
  const s=p.sources||{},dl=el('dl');
  const sourceFields=activeGame==='small-mary'?[[s.legacy?'安全後端啟用時餘額':'初始分數',s.baseline],['遊戲收分',s.collected],['押注支出',-(s.spent||0)],['清除押注退款',s.refunded],['遊戲淨變動',s.gameNet],[`好友贈送（${number(s.receivedCount)} 次）`,s.received],[`送給好友（${number(s.sentCount)} 次）`,-(s.sent||0)],['每日領取',s.daily],['系統活動補分',s.campaigns],['開發者自動補分',s.developerRefill],[`後台發放（${number(s.adminGrantCount)} 次）`,s.adminGranted],['未對帳差額',s.unexplained]]:
    [['開始監控時餘額',s.baseline],['已記錄遊戲收分',s.collected],['已記錄押注支出',Number.isFinite(s.spent)?-s.spent:undefined],['已記錄每日領取',s.daily],['已記錄遊戲淨變動',s.gameNet],['未對帳差額',s.unexplained]];
  for(const [label,value] of sourceFields)dl.append(el('dt',label),el('dd',Number.isFinite(value)?number(value):'未提供'));
  source.append(dl);
  if(activeGame!=='small-mary')source.append(el('p',`開始記錄：${date(p.auditSince)}。僅保留最近 32 筆成功操作，啟用前的歷史不會補造；最新結果可能在下一次操作時補送。`));
  parts.push(source);
  const risk=el('section',undefined,'detail-section');risk.append(el('h3','風險觀察'),el('p',risks(p)),el('p','高分、連續猜中、網路重試與開發者補分，本身都不代表作弊。'));
  if(p.moderation?.at)risk.append(el('p',`${p.moderation.suspended?'暫停':'恢復'}：${p.moderation.reason} · ${date(p.moderation.at)}`));
  if(caps().moderation&&p.uid!==user.uid&&!p.developer){const control=button(p.moderation?.suspended?'恢復帳號':'暫停帳號',()=>openModeration(p));control.disabled=busy||!connected;risk.append(control);}
  if(caps().grants){const grant=button('發放分數給這位玩家',()=>openGrant([p]));grant.disabled=busy||!connected||!!p.moderation?.suspended;risk.append(grant);}
  if(!caps().moderation)risk.append(el('p','此遊戲目前提供監看與稽核，尚未提供後台停權或發分。'));
  parts.push(risk);content.replaceChildren(...parts);
}
function openDetail(uid){selectedUid=uid;detailVersion='';$('detail').hidden=false;renderDetail();loadHistory(true);}
$('close-detail').onclick=()=>{selectedUid=null;$('detail').hidden=true;historyGeneration++;historyStop?.();historyStop=null;};
function historyQuery(uid, cursor=null) {const clauses=[dbSdk.orderByChild('at'),dbSdk.limitToLast(50)];if(cursor)clauses.push(dbSdk.endBefore(cursor.at,cursor.key));return dbSdk.query(dbSdk.ref(db,`${historyMode}/${uid}`),...clauses);}
function displayHistory(snap,reset) {const items=[];snap.forEach(child=>items.push({key:child.key,...child.val()}));if(reset)$('history').replaceChildren();$('history').append(...items.slice().reverse().map(e=>eventNode(e)));historyCursor=items[0]||null;$('more-history').disabled=items.length<50;$('history-status').textContent=items.length?'時間依台灣時區顯示；每頁 50 筆。':'尚無紀錄。';}
async function loadHistory(reset=false) {
  if(!selectedUid)return;const uid=selectedUid,gen=++historyGeneration;
  $('history-status').textContent='載入紀錄中…';$('more-history').disabled=true;
  if(activeGame!=='small-mary'){
    historyStop?.();$('history').replaceChildren();
    historyStop=dbSdk.onValue(dbSdk.ref(db,'auditEvents/'+uid),snap=>{
      if(gen!==historyGeneration)return;
      const events=pokerHistory(snap.val());$('history').replaceChildren(...events.map(e=>eventNode(e)));
      $('history-status').textContent=`最近 ${events.length} 筆成功操作（最多 32 筆）；更早紀錄不保留。`;
    },()=>{if(gen===historyGeneration)$('history-status').textContent='無法讀取稽核紀錄，請重新連線。';});return;
  }
  if(reset){historyStop?.();$('history').replaceChildren();historyCursor=null;
    historyStop=dbSdk.onValue(historyQuery(uid),snap=>{if(gen===historyGeneration)displayHistory(snap,true);},()=>{if(gen===historyGeneration)$('history-status').textContent='紀錄載入失敗，請重新選擇紀錄類型。';});
  }else{historyStop?.();try{const snap=await dbSdk.get(historyQuery(uid,historyCursor));if(gen===historyGeneration)displayHistory(snap,false);}catch{if(gen===historyGeneration){$('history-status').textContent='讀取失敗，請重試。';$('more-history').disabled=false;}}}
}
$('history-all').onclick=()=>{historyMode='auditEvents';loadHistory(true);};$('history-gifts').onclick=()=>{historyMode='monitorTransfers';loadHistory(true);};$('more-history').onclick=()=>loadHistory(false);
function openModeration(p){moderationTarget={...p};pendingCommand=null;$('reason').value='';$('moderation-status').textContent='';$('moderation-title').textContent=(p.moderation?.suspended?'恢復：':'暫停：')+p.name;$('moderation-impact').textContent=p.moderation?.suspended?'恢復後可繼續原本的遊戲與分數。':'會阻止押注、比大小、收分、每日領取及轉分，既有分數與本局保留。';$('moderation-dialog').showModal();}
function openGrant(targets){if(busy)return;grantTargets=targets.filter(p=>!p.moderation?.suspended);if(!grantTargets.length)return notice('沒有可發放的玩家。');if(grantTargets.length>500)return notice('每批最多 500 位，請搜尋後分批選取。',true);pendingCommand=null;$('grant-reason').value='';$('grant-status').textContent='';$('grant-recipients').replaceChildren(...grantTargets.map(p=>el('p',p.name+' · '+p.uid)));$('grant-amount').value='50';grantTotal();$('grant-dialog').showModal();}
function grantTotal(){$('grant-total').textContent=`${grantTargets.length} 位 × ${number($('grant-amount').value)} 分 = 共 ${number(grantTargets.length*Number($('grant-amount').value))} 分`;}
for(let n=50;n<=1000;n+=50){const o=el('option','+'+n+' 分');o.value=n;$('grant-amount').append(o);}
$('grant-amount').onchange=grantTotal;$('grant-selected').onclick=()=>openGrant(rows.filter(p=>selected.has(p.uid)));$('grant-online').onclick=()=>openGrant(rows.filter(p=>p.online));$('grant-all').onclick=()=>openGrant(rows);$('clear-selection').onclick=()=>{selected.clear();render();};
for(const name of ['moderation','grant']){
  $('cancel-'+name).onclick=()=>{if(!busy)$(name+'-dialog').close();};
  $(name+'-dialog').addEventListener('cancel',event=>{if(busy||pendingCommand)event.preventDefault();});
}
async function executeAdmin(command) {
  if(command.action==='adminGrant'&&!caps().grants||command.action==='moderate'&&!caps().moderation)throw new Error('此遊戲尚未提供這項管理操作。');
  if(!isDeveloper(user)||!connected||!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(status?.apiUrl||''))throw new Error('請確認開發者登入與連線。');
  const session=generation,actor=user;
  let stop,timeout,finished=false,firstSnapshot=false,deferredQuota;
  try{return await new Promise((resolve,reject)=>{
    timeout=setTimeout(()=>reject(new Error('尚未確認完成，請按確認重試同一操作，不會重複發分。')),45000);
    stop=dbSdk.onValue(dbSdk.ref(db,'adminAudit/'+command.requestId),snap=>{
      firstSnapshot=true;
      if(snap.exists()&&session===generation){finished=true;resolve(snap.val());}
      else if(deferredQuota)reject(deferredQuota);
    },()=>{firstSnapshot=true;if(deferredQuota)reject(deferredQuota);});
    if(finished)return;
    sendBackend({endpoint:status.apiUrl,command,getToken:()=>actor.getIdToken(),isCurrent:()=>session===generation&&!finished,
      isUsageCurrent:()=>session===generation,onUsage:usage=>usageNotice.observe(usage),timeoutMs:45000})
      .then(data=>{if(session!==generation)throw new Error('登入狀態已變更。');resolve(data);}).catch(error=>{
        if(error.reason==='google-urlfetch-daily'&&!firstSnapshot){
          // A known receipt can still finish the action during browser backoff.
          // Do not wait indefinitely if the independent Firebase read stalls.
          deferredQuota=error;clearTimeout(timeout);timeout=setTimeout(()=>reject(error),2000);
        } else reject(error);
      });
  });}finally{clearTimeout(timeout);stop?.();}
}
async function submitAdmin(kind, makeCommand) {
  if(busy)return;busy=true;const form=$(kind+'-form'),fields=[...form.querySelectorAll('button,input,select,textarea')];fields.forEach(e=>e.disabled=true);$(kind+'-status').textContent='正在安全送出，請稍候…';
  try{pendingCommand ||= makeCommand();savePending();await executeAdmin(pendingCommand);pendingCommand=null;savePending();$(kind+'-dialog').close();notice(kind==='grant'?'後台發分已完成，帳目與所有收件者分數同步更新。':'帳號管理狀態已更新。');}
  catch(error){$(kind+'-status').textContent=error.message;if(error.code&&!['internal','unavailable','resource-exhausted','aborted'].includes(error.code)){pendingCommand=null;savePending();}}
  finally{busy=false;fields.forEach(e=>e.disabled=!!pendingCommand&&e.tagName!=='BUTTON');$('cancel-'+kind).disabled=!!pendingCommand;detailVersion='';render();}
}
$('moderation-form').onsubmit=event=>{event.preventDefault();submitAdmin('moderation',()=>({action:'moderate',requestId:crypto.randomUUID(),args:{targetUid:moderationTarget.uid,suspended:!moderationTarget.moderation?.suspended,expectedVersion:moderationTarget.moderation?.version||0,reason:$('reason').value.trim()}}));};
$('grant-form').onsubmit=event=>{event.preventDefault();submitAdmin('grant',()=>({action:'adminGrant',requestId:crypto.randomUUID(),args:{recipientUids:grantTargets.map(p=>p.uid),amount:Number($('grant-amount').value),reason:$('grant-reason').value.trim()}}));};
for(const name of ['search','filter'])$(name).addEventListener(name==='search'?'input':'change',()=>{page=0;scheduleRender();});$('previous').onclick=()=>{page--;render();};$('next').onclick=()=>{page++;render();};
function resetView() {
  pokerRates.reset();
  generation++; historyStop?.(); historyStop=null; historyGeneration++; activeEpoch=-1;
  user=null; status=null; connected=false; rows=[]; players=Object.create(null); presence=Object.create(null); alerts=Object.create(null);
  try{usageNotice.refresh();}catch{}
  rowsByUid.clear();rowNodes.clear();ranks=null;feedDirty=true;selected.clear();selectedUid=null;detailVersion='';pendingCommand=null;page=0;
  $('detail').hidden=true;$('dashboard').hidden=true;
  for(const id of ['players','feed','history','detail-content','grant-recipients'])$(id).replaceChildren();
  $('moderation-dialog').close();$('grant-dialog').close();
}
function renderGames() {
  if(!monitor)return;
  const states=[...monitor.states.values()],authorized=states.some(s=>s.user);
  $('game-switch').hidden=!authorized;
  $('logout').hidden=!states.some(s=>s.signedIn);
  $('login').hidden=states.every(s=>s.user);
  $('login').textContent=authorized?'同步三款登入':'開發者 Google 登入';
  for(const state of states){
    const card=document.querySelector(`[data-monitor-game="${state.id}"]`);
    card.setAttribute('aria-pressed',String(state.id===activeGame));
    card.disabled=busy||loginBusy||!!pendingCommand;
    const label=card.querySelector('.game-state');
    if(!state.user)label.textContent=state.error||(!state.checked?'確認權限中…':state.signedIn?'無監控權限':'尚未登入');
    else if(!state.ready)label.textContent='同步監控資料中…';
    else {
      const uids=Object.keys(state.players),online=uids.filter(uid=>Object.values(state.presence[uid]||{}).some(s=>state.id==='golden-poker-5pk'?s.online===true:['visible','hidden'].includes(s.visibility))).length;
      label.textContent=`${state.connected?'●':'○'} ${online} 在線 · ${uids.length} 玩家${state.connected?'':' · 已離線'}`;
    }
  }
}
function useSnapshot(state,reason) {
  quotaPanel.sync();
  if(state.id!==activeGame){scheduleRender();return;}
  if(activeEpoch!==state.epoch){
    resetView();activeEpoch=state.epoch;user=state.user;
    try{usageNotice.refresh();}catch{}
    if(user){try{const saved=JSON.parse(sessionStorage.getItem(pendingAdminKey(activeGame,user.uid))||'null');if(saved&&['adminGrant','moderate'].includes(saved.action)&&typeof saved.requestId==='string'&&saved.args)pendingCommand=saved;}catch{}}
  }
  db=state.db;user=state.user;status=state.status;connected=state.connected;offset=state.offset;
  players=state.players;presence=state.presence;alerts=state.alerts;
  if(typeof reason==='object'&&reason.collection==='players'){
    if(!reason.previous||!reason.next||reason.previous.credits!==reason.next.credits)ranks=null;
    if(!reason.next){selected.delete(reason.uid);rowNodes.delete(reason.uid);if(selectedUid===reason.uid)$('close-detail').click();}
    feedDirty=true;
  }
  $('dashboard').hidden=!user;
  $('active-game-title').textContent=title()+' · 玩家動態';
  pokerRates.sync();
  $('scope-note').textContent=activeGame==='golden-poker-7pk'?'可調整 7PK 全體玩家適用的高手模式機率，不提供個別玩家發分、停權或轉分。':activeGame==='small-mary'?'僅管理小瑪莉帳號與積分，操作不影響其他遊戲。':'監看模式：僅顯示此遊戲已提交的資料；不提供停權、發分或轉分。';
  $('grant-controls').hidden=!caps().grants;
  $('history-gifts').hidden=!caps().transfers;
  $('more-history').hidden=activeGame!=='small-mary';
  $('feed-description').textContent=activeGame==='small-mary'?'最近 30 筆已確認事件；完整紀錄請點玩家查看。':'最近已結算結果；點玩家查看最近 32 筆成功操作。';
  $('connection').textContent=connected?'● 即時連線':'○ 已離線，資料暫停更新';$('connection').className=connected?'online':'danger';
  $('updated').textContent=state.updatedAt?'最後同步 '+date(state.updatedAt):'等待監控資料';
  if(!user)notice(state.error||(!state.checked?'正在確認開發者權限…':state.signedIn?'此帳號沒有監控權限，請改用開發者 Google 帳號。':'僅限開發者，請登入或同步此遊戲的 Google 登入。'),true);
  else if(state.error)notice(state.error,true);
  else if(!status?.monitorEnabled)notice(title()+'監控資料尚未就緒，等待後端初始化。',true);
  else if(status.gameEnabled===false)notice(title()+'系統維護中；監控持續提供已確認資料。',true);
  else if(['session','ready','status','selected'].includes(reason))notice('已驗證開發者 · '+title()+' 即時監控');
  scheduleRender();
}
function connectMonitors(){
  monitor?.close();quotaPanel.sync();resetView();
  const entries=ARCADE_GAMES.map(game=>{const app=appSdk.getApp(game.id);return {...game,app,auth:authSdk.getAuth(app)};});
  monitor=createMonitorConnections({entries,authSdk,dbSdk,isDeveloper,onChange:useSnapshot});
  quotaPanel.sync();
}
for(const card of document.querySelectorAll('[data-monitor-game]'))card.onclick=()=>{
  if(pokerRates.busy||busy||loginBusy||pendingCommand||card.dataset.monitorGame===activeGame)return;
  activeGame=card.dataset.monitorGame;resetView();$('search').value='';$('filter').value='all';historyMode='auditEvents';
  useSnapshot(monitor.states.get(activeGame),'selected');
  render();
};
$('login').onclick=async()=>{
  if(loginBusy||busy)return;loginBusy=true;$('login').disabled=true;renderGames();
  try{await arcade.signIn();notice('三款登入已同步，正在確認各遊戲監控權限。');}
  catch(error){notice(error.message||'登入未完成，請重試。',true);}
  finally{loginBusy=false;$('login').disabled=false;renderGames();}
};
$('logout').onclick=async()=>{if(pokerRates.busy||busy||loginBusy)return;loginBusy=true;try{await arcade.signOutAll();}catch(error){notice(error.message,true);}finally{loginBusy=false;renderGames();}};
$('reconnect').onclick=()=>{if(!pokerRates.busy&&!busy&&!loginBusy&&!pendingCommand)connectMonitors();};
connectMonitors();
setInterval(()=>{if(user&&rows.some(p=>p.running&&p.lockedUntil<=Date.now()+offset))scheduleRender();},1000);
