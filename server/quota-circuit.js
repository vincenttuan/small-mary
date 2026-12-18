// Advisory outage control only. Never caches identities, balances or receipts.
const MARY_QUOTA_KEY='MARY_URLFETCH_CIRCUIT_V1', MARY_QUOTA_WAIT=300000;
let maryQuotaProbe=null,maryQuotaFetchSucceeded=false,maryQuotaFailed=false;
function maryQuotaError(wait=MARY_QUOTA_WAIT) {
  return Object.assign(new GameError('resource-exhausted','Google 免費連線額度暫時用盡，積分與未確認操作已保留，請稍後再試。'),
    {reason:'google-urlfetch-daily',scope:'owner',retryAfterMs:Math.max(1,Math.min(MARY_QUOTA_WAIT,wait))});
}
function isMaryDailyUrlFetchError(error) {
  const message=String(error?.message||error);
  return /urlfetch/i.test(message) && !/in a short time|短時間/i.test(message) &&
    (/單日|too many times for one day|daily quota/i.test(message)||/Service invoked too many times:\s*urlfetch[.。]?\s*$/i.test(message));
}
function maryFetch(url,options) {
  recordMaryUsageAttempt(1);
  try {const response=UrlFetchApp.fetch(url,options);maryQuotaFetchSucceeded=true;return response;}
  catch(error){
    if(!isMaryDailyUrlFetchError(error))throw error;
    try {recordMaryQuotaOutage();} catch {}
    throw maryQuotaError();
  }
}
function maryFetchAll(requests) {
  recordMaryUsageAttempt(requests.length);
  try {const responses=UrlFetchApp.fetchAll(requests);maryQuotaFetchSucceeded=true;return responses;}
  catch(error){
    if(!isMaryDailyUrlFetchError(error))throw error;
    try {recordMaryQuotaOutage();} catch {}
    throw maryQuotaError();
  }
}
function cacheMaryQuotaState(state) {
  // Never cache a healthy/missing state: an old negative read could overwrite
  // a newly discovered outage. A normal request pays one Properties read.
  if(!state)return;
  try {CacheService.getScriptCache().put(MARY_QUOTA_KEY,JSON.stringify({state,expires:Date.now()+21600000}),21600);} catch {}
}
function readMaryQuotaState() {
  try {
    const cached=JSON.parse(CacheService.getScriptCache().get(MARY_QUOTA_KEY)||'null');
    if(cached?.expires>Date.now())return cached.state;
  } catch {}
  const state=JSON.parse(PropertiesService.getScriptProperties().getProperty(MARY_QUOTA_KEY)||'null');
  cacheMaryQuotaState(state);return state;
}
function checkMaryQuotaCircuit() {
  maryQuotaProbe=null;maryQuotaFetchSucceeded=false;maryQuotaFailed=false;
  const known=readMaryQuotaState();
  if(!known)return;
  if(known.until>Date.now())throw maryQuotaError(known.until-Date.now());
  // One bounded half-open probe per lease. No network runs under this lock.
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(1000))throw maryQuotaError();
  try {
    const properties=PropertiesService.getScriptProperties();
    const current=JSON.parse(properties.getProperty(MARY_QUOTA_KEY)||'null');
    if(!current){try {CacheService.getScriptCache().remove(MARY_QUOTA_KEY);} catch {}return;}
    if(current.until>Date.now()){cacheMaryQuotaState(current);throw maryQuotaError(current.until-Date.now());}
    const probe=Utilities.getUuid(),state={...current,probe,until:Date.now()+360000};
    properties.setProperty(MARY_QUOTA_KEY,JSON.stringify(state));
    cacheMaryQuotaState(state);maryQuotaProbe=probe;
  } finally {lock.releaseLock();}
}
function recordMaryQuotaOutage() {
  maryQuotaFailed=true;
  const state={at:Date.now(),until:Date.now()+MARY_QUOTA_WAIT,probe:null};
  cacheMaryQuotaState(state);
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(1000))return;
  try {
    PropertiesService.getScriptProperties().setProperty(MARY_QUOTA_KEY,JSON.stringify(state));
    cacheMaryQuotaState(state);
  } finally {lock.releaseLock();}
}
function finishMaryQuotaProbe() {
  if(!maryQuotaProbe||!maryQuotaFetchSucceeded||maryQuotaFailed)return;
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(1000))return;
  try {
    const properties=PropertiesService.getScriptProperties();
    const current=JSON.parse(properties.getProperty(MARY_QUOTA_KEY)||'null');
    // A later confirmed outage must survive a late successful probe response.
    if(current?.probe===maryQuotaProbe) {
      properties.deleteProperty(MARY_QUOTA_KEY);
      try {CacheService.getScriptCache().remove(MARY_QUOTA_KEY);} catch {}
    }
  } catch {} finally {lock.releaseLock();}
}
