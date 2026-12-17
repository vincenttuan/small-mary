import { firebaseConfig } from './firebase-config.js?v=0e9d64dd2bf9d8d8';
import { isDeveloper } from './account-state.js?v=0e9d64dd2bf9d8d8';
import { googleAvatar } from './leaderboard.js?v=0e9d64dd2bf9d8d8';
import { monitorRows, rankMonitorPlayers, actionNames, betLabel, resultLabel } from './monitor-model.js?v=0e9d64dd2bf9d8d8';
import { registerUpdateGuard } from './app-update.js?v=0e9d64dd2bf9d8d8';
actionNames['admin-grant']='後台發放';

const $ = id => document.getElementById(id), number = n => Number(n || 0).toLocaleString('zh-TW');
const date = n => n ? new Date(n).toLocaleString('zh-TW',{timeZone:'Asia/Taipei',hour12:false}) : '—';
function el(tag, text, className) { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if(className) node.className=className; return node; }
function button(text, action) { const b=el('button',text); b.type='button'; b.addEventListener('click',action); return b; }
let busy=false, loginBusy=false;
let rowsByUid=new Map(), rowNodes=new Map(), ranks=null, feedDirty=true;
registerUpdateGuard(()=>!busy&&!loginBusy&&!document.querySelector('dialog[open]'));
const sdk='https://www.gstatic.com/firebasejs/13.5.0/';
const [appSdk, authSdk, dbSdk]=await Promise.all(['firebase-app.js','firebase-auth.js','firebase-database.js'].map(f=>import(sdk+f)));
const app=appSdk.initializeApp(firebaseConfig,'small-mary'), auth=authSdk.getAuth(app), db=dbSdk.getDatabase(app);
await authSdk.setPersistence(auth,authSdk.browserLocalPersistence);
let user=null, generation=0, watches=[], players=Object.create(null), presence=Object.create(null), alerts=Object.create(null), rows=[], status=null, connected=false, offset=0, page=0;
let selectedUid=null, selected=new Set(), detailVersion='', historyStop=null, historyMode='auditEvents', historyCursor=null, historyGeneration=0;
let moderationTarget=null, grantTargets=[], pendingCommand=null, messageTimer, renderQueued=false;
function savePending(){try{const key='small-mary:admin-pending:'+user.uid;pendingCommand?sessionStorage.setItem(key,JSON.stringify(pendingCommand)):sessionStorage.removeItem(key);}catch{}}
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
  else if(['guess','playSelection','spinSelection','continuePlay','settle'].includes(event.action)) li.append(el('p',resultLabel(event)+' · '+betLabel(event.bets)));
  if(event.before&&event.after) li.append(el('p',`Credits ${number(event.before.credits)} → ${number(event.after.credits)} · Bonus ${number(event.before.bonus)} → ${number(event.after.bonus)}`));
  if(event.requestId) li.append(el('p',`紀錄：${event.requestId}`,'uid'));
  return li;
}
function render() {
  if(!user)return;
  ranks ||= rankMonitorPlayers(players);
  rows=monitorRows(players,presence,alerts,Date.now()+offset,ranks);
  rowsByUid=new Map(rows.map(p=>[p.uid,p]));
  $('online-count').textContent=rows.filter(p=>p.online).length;
  $('playing-count').textContent=rows.filter(p=>p.running&&!p.moderation?.suspended).length;
  $('risk-count').textContent=rows.filter(p=>p.risks.length).length;
  $('suspended-count').textContent=rows.filter(p=>p.moderation?.suspended).length;
  $('total').textContent=`${rows.length} 位玩家`;
  const term=$('search').value.normalize('NFKC').trim().toLowerCase(), filter=$('filter').value;
  const found=rows.filter(p=>(!term||(p.name+' '+p.uid).normalize('NFKC').toLowerCase().includes(term))&&
    (filter==='all'||filter==='online'&&p.online||filter==='offline'&&!p.online||filter==='risk'&&p.risks.length||filter==='suspended'&&p.moderation?.suspended));
  page=Math.min(page,Math.max(0,Math.ceil(found.length/50)-1));
  const body=document.createDocumentFragment(), nextNodes=new Map();
  for(const p of found.slice(page*50,page*50+50)) {
    const signature=JSON.stringify([p.revision,p.rank,p.online,p.status,p.preview,p.risks,selected.has(p.uid)]);
    const cached=rowNodes.get(p.uid);
    if(cached?.signature===signature){body.append(cached.node);nextNodes.set(p.uid,cached);continue;}
    const tr=el('tr'); tr.dataset.uid=p.uid;
    const identity=el('td'), person=el('div',undefined,'person'), pick=el('input');pick.type='checkbox';pick.checked=selected.has(p.uid);pick.disabled=!!p.moderation?.suspended;pick.setAttribute('aria-label','選取 '+p.name);pick.className='pick';
    pick.onchange=()=>{pick.checked?selected.add(p.uid):selected.delete(p.uid);selectionUI();};
    person.append(pick,avatar(p),button(p.name||'玩家',()=>openDetail(p.uid)));identity.append(person,el('p',`${p.online?'● 在線':'○ 離線'} · ${p.status}`,p.online?'online':''),el('p',`最後操作 ${date(p.lastActivity)}`));
    const money=el('td');money.append(el('strong',number(p.credits)),el('p','Bonus '+number(p.bonus)));
    const round=el('td');round.append(el('span',resultLabel(p.lastRound)),el('p','已確認：'+betLabel(p.lastRound?.bets||p.bets)));
    if(p.preview?.visibility==='visible')round.append(el('p','選擇中（未送出）：'+betLabel(p.preview.bets.split(',').map(Number))));
    const gifts=el('td');gifts.append(el('span',`送 ${number(p.sources?.sentCount)} 次／${number(p.sources?.sent)} 分`),el('p',`收 ${number(p.sources?.receivedCount)} 次／${number(p.sources?.received)} 分`),el('p',`後台 +${number(p.sources?.adminGranted)} 分`));
    const risk=el('td');risk.append(el('span',p.moderation?.suspended?'已暫停':p.risks.length?'需查證':'未觸發提示',p.risks.length?'warning':''),el('p',p.risks[0]|| (p.developer?'開發者測試帳號':'')),button('查看／管理',()=>openDetail(p.uid)));
    const prior=cached?.node;if(prior&&prior.dataset.revision!==String(p.revision))tr.classList.add('changed');tr.dataset.revision=p.revision;
    tr.append(identity,money,round,el('td','#'+p.rank),gifts,risk);body.append(tr);nextNodes.set(p.uid,{signature,node:tr});
  }
  if(!found.length){const tr=el('tr'),td=el('td','沒有符合條件的玩家');td.colSpan=6;tr.append(td);body.append(tr);}
  rowNodes=nextNodes;$('players').replaceChildren(body);$('previous').disabled=!page;$('next').disabled=(page+1)*50>=found.length;
  $('page-label').textContent=`${page+1} / ${Math.max(1,Math.ceil(found.length/50))}`;selectionUI();
  $('grant-online').disabled=busy||!connected||!rows.some(p=>p.online&&!p.moderation?.suspended);
  $('grant-all').disabled=busy||!connected||!rows.some(p=>!p.moderation?.suspended);
  if(feedDirty){feedDirty=false;const feed=rows.flatMap(p=>(p.events||[]).map(e=>({...e,name:p.name}))).sort((a,b)=>b.at-a.at).slice(0,30);
  $('feed').replaceChildren(...feed.map(e=>eventNode(e,e.name)));}
  renderDetail();
  restorePendingDialog();
}
function renderDetail() {
  const p=rowsByUid.get(selectedUid);if(!p)return;
  const signature=JSON.stringify(p);if(detailVersion===signature)return;detailVersion=signature;
  $('detail-title').textContent=p.name||'玩家';const content=$('detail-content'),parts=[];
  parts.push(el('p',p.uid,'uid'),el('p',`${p.online?'● 在線':'○ 離線'} · ${p.status}`));
  const grid=el('div',undefined,'detail-grid');for(const [label,value] of [['Credits',p.credits],['Bonus（尚未收分）',p.bonus],['排名',p.rank],['最後分數版本',p.revision]]){const cell=el('article',label);cell.append(el('strong',number(value)));grid.append(cell);}parts.push(grid);
  const source=el('section',undefined,'detail-section');source.append(el('h3','分數從哪裡來'),el('p','以下為累計來源與流向；已花掉的分數不會被假定屬於某一來源。'));
  const s=p.sources||{},dl=el('dl');for(const [label,value] of [[s.legacy?'安全後端啟用時餘額':'初始分數',s.baseline],['遊戲收分',s.collected],['押注支出',-(s.spent||0)],['清除押注退款',s.refunded],['遊戲淨變動',s.gameNet],[`好友贈送（${number(s.receivedCount)} 次）`,s.received],[`送給好友（${number(s.sentCount)} 次）`,-(s.sent||0)],['每日領取',s.daily],['系統活動補分',s.campaigns],['開發者自動補分',s.developerRefill],[`後台發放（${number(s.adminGrantCount)} 次）`,s.adminGranted],['未對帳差額',s.unexplained]])dl.append(el('dt',label),el('dd',number(value)));source.append(dl);parts.push(source);
  const risk=el('section',undefined,'detail-section');risk.append(el('h3','風險觀察'),el('p',risks(p)),el('p','高分、連續猜中、網路重試與開發者補分，本身都不代表作弊。'));
  if(p.moderation?.at)risk.append(el('p',`${p.moderation.suspended?'暫停':'恢復'}：${p.moderation.reason} · ${date(p.moderation.at)}`));
  if(p.uid!==user.uid&&!p.developer){const control=button(p.moderation?.suspended?'恢復帳號':'暫停帳號',()=>openModeration(p));control.disabled=busy||!connected;risk.append(control);}
  const grant=button('發放分數給這位玩家',()=>openGrant([p]));grant.disabled=busy||!connected||!!p.moderation?.suspended;risk.append(grant);parts.push(risk);content.replaceChildren(...parts);
}
function openDetail(uid){selectedUid=uid;detailVersion='';$('detail').hidden=false;renderDetail();loadHistory(true);}
$('close-detail').onclick=()=>{selectedUid=null;$('detail').hidden=true;historyGeneration++;historyStop?.();historyStop=null;};
function historyQuery(uid, cursor=null) {const clauses=[dbSdk.orderByChild('at'),dbSdk.limitToLast(50)];if(cursor)clauses.push(dbSdk.endBefore(cursor.at,cursor.key));return dbSdk.query(dbSdk.ref(db,`${historyMode}/${uid}`),...clauses);}
function displayHistory(snap,reset) {const items=[];snap.forEach(child=>items.push({key:child.key,...child.val()}));if(reset)$('history').replaceChildren();$('history').append(...items.slice().reverse().map(e=>eventNode(e)));historyCursor=items[0]||null;$('more-history').disabled=items.length<50;$('history-status').textContent=items.length?'時間依台灣時區顯示；每頁 50 筆。':'尚無紀錄。';}
async function loadHistory(reset=false) {
  if(!selectedUid)return;const uid=selectedUid,gen=++historyGeneration;
  $('history-status').textContent='載入紀錄中…';$('more-history').disabled=true;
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
  if(!isDeveloper(user)||!connected||!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(status?.apiUrl||''))throw new Error('請確認開發者登入與連線。');
  const session=generation,idToken=await user.getIdToken();if(session!==generation)throw new Error('登入狀態已變更。');
  let stop,timeout;
  try{return await new Promise((resolve,reject)=>{
    timeout=setTimeout(()=>reject(new Error('尚未確認完成，請按確認重試同一操作，不會重複發分。')),45000);
    stop=dbSdk.onValue(dbSdk.ref(db,'adminAudit/'+command.requestId),snap=>{if(snap.exists()&&session===generation)resolve(snap.val());},()=>{});
    fetch(status.apiUrl,{method:'POST',credentials:'omit',headers:{'Content-Type':'text/plain;charset=UTF-8'},body:JSON.stringify({idToken,command}),signal:AbortSignal.timeout(45000)})
      .then(r=>{if(!r.ok)throw new Error('連線未完成，請重試同一操作。');return r.json();}).then(p=>{if(session!==generation)throw new Error('登入狀態已變更。');if(!p.ok){const e=new Error(p.error?.message||'操作未完成');e.code=p.error?.code;throw e;}resolve(p.data);}).catch(reject);
  });}finally{clearTimeout(timeout);stop?.();}
}
async function submitAdmin(kind, makeCommand) {
  if(busy)return;busy=true;const form=$(kind+'-form'),fields=[...form.querySelectorAll('button,input,select,textarea')];fields.forEach(e=>e.disabled=true);$(kind+'-status').textContent='正在安全送出，請稍候…';
  try{pendingCommand ||= makeCommand();savePending();await executeAdmin(pendingCommand);pendingCommand=null;savePending();$(kind+'-dialog').close();notice(kind==='grant'?'後台發分已完成，帳目與所有收件者分數同步更新。':'帳號管理狀態已更新。');}
  catch(error){$(kind+'-status').textContent=error.message;if(error.code&&!['internal','unavailable','resource-exhausted'].includes(error.code)){pendingCommand=null;savePending();}}
  finally{busy=false;fields.forEach(e=>e.disabled=!!pendingCommand&&e.tagName!=='BUTTON');$('cancel-'+kind).disabled=!!pendingCommand;detailVersion='';render();}
}
$('moderation-form').onsubmit=event=>{event.preventDefault();submitAdmin('moderation',()=>({action:'moderate',requestId:crypto.randomUUID(),args:{targetUid:moderationTarget.uid,suspended:!moderationTarget.moderation?.suspended,expectedVersion:moderationTarget.moderation?.version||0,reason:$('reason').value.trim()}}));};
$('grant-form').onsubmit=event=>{event.preventDefault();submitAdmin('grant',()=>({action:'adminGrant',requestId:crypto.randomUUID(),args:{recipientUids:grantTargets.map(p=>p.uid),amount:Number($('grant-amount').value),reason:$('grant-reason').value.trim()}}));};
for(const name of ['search','filter'])$(name).addEventListener(name==='search'?'input':'change',()=>{page=0;scheduleRender();});$('previous').onclick=()=>{page--;render();};$('next').onclick=()=>{page++;render();};
$('login').onclick=async()=>{loginBusy=true;$('login').disabled=true;try{const provider=new authSdk.GoogleAuthProvider();provider.setCustomParameters({prompt:'select_account'});await authSdk.signInWithPopup(auth,provider);}catch{notice('登入未完成，請重試。');}finally{loginBusy=false;$('login').disabled=false;}};
$('logout').onclick=()=>{if(!busy)authSdk.signOut(auth);};
dbSdk.onValue(dbSdk.ref(db,'.info/connected'),snap=>{connected=snap.val()===true;$('connection').textContent=connected?'● 即時連線':'○ 已離線，資料暫停更新';$('connection').className=connected?'online':'danger';scheduleRender();});
dbSdk.onValue(dbSdk.ref(db,'.info/serverTimeOffset'),snap=>{offset=Number(snap.val())||0;});
authSdk.onAuthStateChanged(auth,next=>{
  generation++;watches.forEach(stop=>stop());watches=[];historyStop?.();historyGeneration++;user=null;players=Object.create(null);presence=Object.create(null);alerts=Object.create(null);rows=[];rowsByUid.clear();rowNodes.clear();ranks=null;feedDirty=true;selected.clear();selectedUid=null;detailVersion='';$('detail').hidden=true;$('dashboard').hidden=true;$('players').replaceChildren();$('feed').replaceChildren();$('history').replaceChildren();$('detail-content').replaceChildren();$('grant-recipients').replaceChildren();$('moderation-dialog').close();$('grant-dialog').close();$('logout').hidden=!next;$('login').hidden=!!next;
  if(!next)return notice('僅限開發者使用。請以開發者 Google 帳號登入。',true);
  if(!isDeveloper(next))return notice('此帳號沒有監控權限，請登出後改用開發者帳號。',true);
  user=next;pendingCommand=null;try{const saved=JSON.parse(sessionStorage.getItem('small-mary:admin-pending:'+user.uid)||'null');if(saved&&['adminGrant','moderate'].includes(saved.action)&&typeof saved.requestId==='string'&&saved.args)pendingCommand=saved;}catch{}
  $('dashboard').hidden=false;notice('已驗證開發者，正在同步即時資料…');const session=generation;
  const failed=()=>{if(session===generation)notice('監控資料讀取失敗，請確認權限或重新登入。',true);};
  watches.push(dbSdk.onValue(dbSdk.ref(db,'serviceStatus'),snap=>{
    if(session!==generation)return;status=snap.val()||{};
    if(!status.monitorEnabled)notice('監控資料正在初始化，請稍候。',true);else if(!status.gameEnabled)notice('系統維護中；管理功能仍可使用。',true);
    scheduleRender();
  },failed));
  for(const [path,collection] of [['monitorPlayers',players],['presence',presence],['monitorAlerts',alerts]]) {
    const update=(snap,removed=false)=>{
      if(session!==generation)return;
      const previous=collection[snap.key], next=removed?null:snap.val();
      if(path==='monitorPlayers'){
        if(!next){selected.delete(snap.key);rowNodes.delete(snap.key);}
        if(!previous||!next||previous.credits!==next.credits)ranks=null;
        feedDirty=true;
      }
      if(next===null)delete collection[snap.key];else collection[snap.key]=next;
      $('updated').textContent='最後同步 '+date(Date.now()+offset);scheduleRender();
    };
    const reference=dbSdk.ref(db,path);
    watches.push(dbSdk.onChildAdded(reference,snap=>update(snap),failed),dbSdk.onChildChanged(reference,snap=>update(snap),failed),dbSdk.onChildRemoved(reference,snap=>update(snap,true),failed));
  }
});
setInterval(()=>{if(user&&rows.some(p=>p.running&&p.lockedUntil<=Date.now()+offset))scheduleRender();},1000);
