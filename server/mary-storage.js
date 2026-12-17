// Every canonical Mary write is fenced against delayed requests. Ordinary play
// uses an atomic rules-guarded PATCH. Rare legacy gift/admin batches retain all-or-nothing
// semantics with a root ETag captured BEFORE planning (never a fresh write tag).
let maryBatchSnapshot=null,maryAccountTags={},maryDiagnosticRoot="";
function maryPath(path) { return maryDiagnosticRoot + path; }
function beginMaryStorage(batch=false) {
  maryBatchSnapshot=null;maryAccountTags={};
  if(batch)maryBatchSnapshot=maryDb('/');
}
function marySnapshotRead(path) {
  return path.split('/').filter(Boolean).reduce((value,key)=>value?.[key],maryBatchSnapshot.value)??null;
}
function maryApplyPath(root,path,value) {
  const parts=path.split('/').filter(Boolean);let cursor=root;
  for(const key of parts.slice(0,-1))cursor=cursor[key]||(cursor[key]={});
  if(value===null)delete cursor[parts.at(-1)];else cursor[parts.at(-1)]=value;
}
function maryRequest(path,method='get',value,etag) {
  const headers={Authorization:'Bearer '+ScriptApp.getOAuthToken()};
  if(method==='get')headers['X-Firebase-ETag']='true';
  if(etag!==undefined)headers['if-match']=etag;
  return {url:DATABASE_URL+maryPath(path)+'.json',method,contentType:'application/json',muteHttpExceptions:true,headers,
    ...(value===undefined?{}:{payload:JSON.stringify(value)})};
}
function maryResponse(response) {
  const code=response.getResponseCode();
  if(code===412)return {conflict:true};
  const value=databaseResponse(response),headers=response.getAllHeaders();
  const key=Object.keys(headers).find(k=>k.toLowerCase()==='etag');
  return {value,etag:key?String(headers[key]):null};
}
function maryDb(path,method='get',value,etag) {
  countMaryFetch(1);
  const {url,...options}=maryRequest(path,method,value,etag);
  const result=maryResponse(maryFetch(url,options));
  if(!result.conflict && method!=='get' && path==='/serviceStatus')invalidateMaryServiceCache();
  return result;
}
// This owner request deliberately opts into Rules. No player is given the
// server claim; the OAuth token stays exclusively in Apps Script.
function maryAtomicRequest(updates) {
  const token={server_write:true};
  if(maryDiagnosticRoot) {
    const match=/^\/backendChecks\/concurrency-v2\/([A-Za-z0-9_-]+)$/.exec(maryDiagnosticRoot);
    if(!match)throw new GameError('internal','診斷寫入範圍錯誤。');
    token.diagnostic_run=match[1];
  }
  const auth=encodeURIComponent(JSON.stringify({uid:'small-mary-backend-v1',token}));
  return {url:DATABASE_URL+maryPath('/')+'.json?print=silent&auth_variable_override='+auth,
    method:'patch',contentType:'application/json',muteHttpExceptions:true,
    headers:{Authorization:'Bearer '+ScriptApp.getOAuthToken()},payload:JSON.stringify(updates)};
}
function maryAtomicResponse(response) {
  // A denied atomic write has no partial effects. Keep the original command ID
  // even when a racing attempt may already have committed the same command.
  if([401,403,412].includes(response.getResponseCode()))throw new GameError('aborted','帳戶或服務狀態已更新，請重試原操作。');
  return databaseResponse(response);
}
function maryCommitUpdates(updates) {
  if(maryBatchSnapshot) {
    const root=JSON.parse(JSON.stringify(maryBatchSnapshot.value||{}));
    for(const [path,value] of Object.entries(updates))maryApplyPath(root,path,value);
    if(!maryBatchSnapshot.etag)throw new GameError('unavailable','缺少批次版本資料。');
    if(maryDb('/','put',root,maryBatchSnapshot.etag).conflict)throw new GameError('aborted','資料已更新，整批未寫入；請重試原操作。');
    if(Object.keys(updates).some(path=>path==='serviceStatus'||path.startsWith('serviceStatus/')))invalidateMaryServiceCache();
    // Further reads verify the actual committed database, never this draft.
    maryBatchSnapshot=null;return null;
  }
  const accounts=Object.keys(updates).filter(path=>path.startsWith('players/'));
  if(accounts.length!==1||accounts[0].split('/').length!==2)throw new GameError('internal','多帳戶更新必須使用批次版本保護。');
  const path=accounts[0];
  if(!maryAccountTags['/'+path])throw new GameError('unavailable','缺少讀取時的帳戶版本，未寫入分數。');
  const {url,...options}=maryAtomicRequest(updates);
  countMaryFetch(1);
  const result=maryAtomicResponse(maryFetch(url,options));
  delete maryAccountTags['/'+path];
  return result;
}

// Only Properties counters use ScriptLock. No external HTTP while it is held.
let maryFetchCount=0,maryBudget=null;
const MARY_FETCH_RESERVATION=32, MARY_FETCH_DAILY_LIMIT=18000;
function countMaryFetch(count) {
  if(maryBudget&&maryFetchCount+count>MARY_FETCH_RESERVATION)throw new GameError('resource-exhausted','本次網路重試已達上限，請稍候重試原操作。');
  maryFetchCount+=count;
}
function reserveMaryBudget(command,admin) {
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(3000))throw new GameError('resource-exhausted','服務忙碌，請稍候重試原操作。');
  try {
    const properties=PropertiesService.getScriptProperties(),day=Utilities.formatDate(new Date(),'Asia/Taipei','yyyy-MM-dd');
    const usage=JSON.parse(properties.getProperty('DAILY_USAGE')||'{}');
    const network=JSON.parse(properties.getProperty('DAILY_NETWORK_USAGE')||'{}');
    const used=usage.day===day?usage.count:0,fetches=network.day===day?network.count:0;
    if(!Number.isSafeInteger(used)||used<0||!Number.isSafeInteger(fetches)||fetches<0)throw new GameError('unavailable','服務額度紀錄無法確認。');
    const cost=admin?0:command.action==='gift'?3:1;
    if(used+cost>MAX_ACTIONS_PER_DAY||fetches+MARY_FETCH_RESERVATION>MARY_FETCH_DAILY_LIMIT)throw new GameError('resource-exhausted','今日免費服務額度已達上限，積分已保留。');
    // Reserve worst-case requests; a crashed execution keeps the reservation.
    properties.setProperty('DAILY_NETWORK_USAGE',JSON.stringify({day,count:fetches+MARY_FETCH_RESERVATION}));
    maryBudget={day};
    properties.setProperty('DAILY_USAGE',JSON.stringify({day,count:used+cost}));
  } finally {lock.releaseLock();}
}
function finishMaryBudget() {
  const budget=maryBudget;maryBudget=null;
  if(!budget)return;
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(1000))return; // Conservative reservation is safe to retain.
  try {
    const properties=PropertiesService.getScriptProperties();
    const usage=JSON.parse(properties.getProperty('DAILY_NETWORK_USAGE')||'{}');
    if(usage.day===budget.day&&Number.isSafeInteger(usage.count)&&usage.count>=MARY_FETCH_RESERVATION)
      properties.setProperty('DAILY_NETWORK_USAGE',JSON.stringify({day:usage.day,count:usage.count-MARY_FETCH_RESERVATION+maryFetchCount}));
  } catch {} finally {lock.releaseLock();}
}
