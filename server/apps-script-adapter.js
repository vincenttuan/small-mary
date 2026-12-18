// This adapter runs only in Apps Script. No owner credentials are returned.
const DATABASE_URL = 'https://small-mary-vincenttuan-default-rtdb.asia-southeast1.firebasedatabase.app';
const MAX_ACTIONS_PER_DAY = 3500;

function backendJson(value) { return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON); }
function databaseResponse(response) {
  const code = response.getResponseCode();
  if (code < 200 || code >= 300) throw new GameError('unavailable', '雲端存檔暫時無法存取。');
  return code === 204 ? null : JSON.parse(response.getContentText());
}
function databaseRequest(path, method, data) {
  if((!method||method==='get')&&maryBatchSnapshot)return marySnapshotRead(path);
  if(maryBatchSnapshot&&method==='put')return maryCommitUpdates({[path.replace(/^\//,'')]:data});
  if(method==='patch'&&path==='/'&&Object.keys(data).some(key=>key.startsWith('players/')))return maryCommitUpdates(data);
  if(['put','patch','delete'].includes(method)&&path.startsWith('/players'))throw new GameError('internal','禁止未經版本保護的帳戶寫入。');
  const silent = ['put', 'patch'].includes(method);
  countMaryFetch(1);
  const response = maryFetch(DATABASE_URL + maryPath(path) + '.json' + (silent ? '?print=silent' : ''), {
    method: method || 'get', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    ...(data === undefined ? {} : { payload: JSON.stringify(data) }),
  });
  return databaseResponse(response);
}
function databaseReadMany(paths) {
  if(maryBatchSnapshot)return paths.map(marySnapshotRead);
  const headers = { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() };
  // Each account read captures its own ETag; no shared lock or balance cache.
  countMaryFetch(paths.length);
  return maryFetchAll(paths.map(path => ({ url: DATABASE_URL + maryPath(path) + '.json',
    method: 'get', headers:{...headers,...(path.startsWith('/players/')?{'X-Firebase-ETag':'true'}:{})}, muteHttpExceptions: true }))).map((response,index)=>{
      const value=databaseResponse(response);
      if(paths[index].startsWith('/players/')) {
        const all=response.getAllHeaders(),key=Object.keys(all).find(k=>k.toLowerCase()==='etag');
        if(!key)throw new GameError('unavailable','雲端未提供帳戶版本。');
        maryAccountTags[paths[index]]=String(all[key]);
      }
      return value;
    });
}
// Only advisory service flags are cached. Commit rules inspect the current
// service flags again; private balances and suspension are always read fresh.
function readMaryGameInputs(uid) {
  let cached;
  try {cached=JSON.parse(CacheService.getScriptCache().get('mary-service-status-v2')||'null');} catch {}
  if(cached && Number.isFinite(cached.until) && cached.until>Date.now() && cached.until<=Date.now()+15000)
    return [cached.status,databaseReadMany(['/players/'+uid])[0]];
  const values=databaseReadMany(['/serviceStatus','/players/'+uid]);
  if(values[0] && typeof values[0]==='object') {
    try {CacheService.getScriptCache().put('mary-service-status-v2',JSON.stringify({until:Date.now()+15000,status:values[0]}),15);} catch {}
  }
  return values;
}
function invalidateMaryServiceCache() {
  try {CacheService.getScriptCache().remove('mary-service-status-v2');} catch {}
}
function setupBackend() {
  const properties = PropertiesService.getScriptProperties();
  if (!properties.getProperty('DRAW_SECRET')) properties.setProperty('DRAW_SECRET', Utilities.getUuid() + Utilities.getUuid());
  databaseRequest('/serviceStatus');
  console.log('後端初始化完成；尚未解除維護模式。');
}
function serverRandom(max) {
  const secret = PropertiesService.getScriptProperties().getProperty('DRAW_SECRET');
  if (!secret) throw new GameError('unavailable', '後端尚未初始化。');
  const limit = Math.floor(4294967296 / max) * max;
  let value;
  do {
    const bytes = Utilities.computeHmacSha256Signature(Utilities.getUuid() + ':' + Utilities.getUuid(), secret);
    value = bytes.slice(0, 4).reduce((n, byte) => n * 256 + ((byte + 256) % 256), 0);
  } while (value >= limit);
  return value % max;
}
function verifyPlayer(idToken) {
  if (typeof idToken !== 'string' || idToken.length > 10000 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(idToken)) throw new GameError('unauthenticated', '請重新登入 Google。');
  // Unverified claims may ONLY reject obvious wrong/expired inputs. Passing
  // these checks grants nothing: every accepted call still goes to Google.
  let claims;
  try {claims=JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(idToken.split('.')[1])).getDataAsString());} catch {throw new GameError('unauthenticated','登入資料格式不正確。');}
  if(!claims || claims.aud!=='small-mary-vincenttuan' || claims.iss!=='https://securetoken.google.com/small-mary-vincenttuan' ||
      typeof claims.sub!=='string' || !/^[A-Za-z0-9_-]{1,128}$/.test(claims.sub) || !Number.isSafeInteger(claims.exp) ||
      claims.exp*1000<=Date.now() || claims.firebase?.sign_in_provider!=='google.com')throw new GameError('unauthenticated','登入來源或有效時間不正確。');
  // Google validates the Firebase token against this project's API key.
  countMaryFetch(1);
  const response = maryFetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + FIREBASE_API_KEY, {
    method: 'post', contentType: 'application/json', payload: JSON.stringify({ idToken }), muteHttpExceptions: true,
  });
  if (response.getResponseCode() !== 200) throw new GameError('unauthenticated', 'Google 登入已失效，請重新登入。');
  const user = JSON.parse(response.getContentText()).users?.[0];
  if (!user || user.disabled || !user.emailVerified || !user.providerUserInfo?.some(p => p.providerId === 'google.com') || !/^[A-Za-z0-9_-]{1,128}$/.test(user.localId)) throw new GameError('unauthenticated', '請使用已驗證的 Google 帳號。');
  if(claims.sub!==user.localId)throw new GameError('unauthenticated','登入來源不正確。');
  return { uid: user.localId, email: user.email, emailVerified: true, displayName: user.displayName || '玩家', photoURL: user.photoUrl || '', providerData: [{ providerId: 'google.com' }], googleSubject: user.providerUserInfo.find(p => p.providerId === 'google.com')?.rawId };
}
function rankingEntry(user, record) {
  const name = String(user.displayName || '').trim().slice(0, 40);
  const photoURL = /^https:\/\/[a-zA-Z0-9.-]+\.(googleusercontent|ggpht)\.com\//.test(user.photoURL || '') ? user.photoURL : '';
  return { name: name && !name.includes('@') ? name : '玩家', photoURL, country: '', credits: record.game.credits, revision: record.revision };
}
function onlyGiftRevisions(record, receiptRevision, giftRevision) {
  return record.revision > receiptRevision && record.revision - receiptRevision === (record.engine.giftRevision || 0) - (giftRevision || 0);
}
function giftSearchDirectory() {
  const cache = CacheService.getScriptCache();
  // Cache public profiles only, never tokens, balances or private game records.
  // Small chunks stay within Apps Script's per-entry cache limit.
  try {
    const manifest = JSON.parse(cache.get('gift-directory') || 'null');
    if (manifest) {
      const keys = Array.from({ length: manifest.count }, (_, i) => `gift-directory:${manifest.id}:${i}`);
      const chunks = cache.getAll(keys);
      if (keys.every(k => chunks[k])) return keys.flatMap(k => JSON.parse(chunks[k]));
    }
  } catch { /* Eviction is normal: reload from the authoritative directory. */ }
  const profiles = Object.entries(databaseRequest('/leaderboard') || {})
    .filter(([uid]) => /^[A-Za-z0-9_-]{1,128}$/.test(uid)).map(([uid, row]) => publicPlayer(uid, row));
  try {
    const id = Utilities.getUuid(), values = {}, count = Math.ceil(profiles.length / 25);
    for (let i = 0; i < count; i++) values[`gift-directory:${id}:${i}`] = JSON.stringify(profiles.slice(i * 25, i * 25 + 25));
    if (count) cache.putAll(values, 60);
    cache.put('gift-directory', JSON.stringify({ id, count }), 60);
  } catch { /* Search still works if cache capacity is unavailable. */ }
  return profiles;
}
let maryQuotaSummaryRequested = false;
function doPost(event) {
  maryQuotaSummaryRequested = false;
  beginMaryUsage();
  let response;
  try { response = executeMaryPost(event); }
  finally {
    // executeMaryPost releases all game locks before the shared library runs.
    // A library failure must never replace a committed game response.
    try { const usage = finishMaryUsage(); if (response && usage) response.usage = usage; } catch {}
  }
  // Only the verified developer read-only branch can request aggregate data.
  // Include this execution's authentication attempt before reading the summary.
  if (response?.ok && maryQuotaSummaryRequested) response.data = maryAggregateRecorded ? readMaryQuotaSummary()
    : { schemaVersion: 1, status: 'unavailable', actualRemaining: null };
  return backendJson(response);
}
function executeMaryPost(event) {
  let lock, verifiedUser, observedAction, quotaQuery = false;
  maryDiagnosticRoot=""; beginMaryStorage(); maryFetchCount=0; maryBudget=null;
  maryQuotaProbe=null;maryQuotaFetchSucceeded=false;maryQuotaFailed=false;
  try {
    const body = event?.postData?.contents || '';
    if (body.length > 80000) throw new GameError('invalid-argument', '請求過大。');
    const payload = JSON.parse(body);
    if (Object.keys(payload).some(key => !['idToken', 'command'].includes(key))) throw new GameError('invalid-argument', '請求格式錯誤。');
    quotaQuery = payload.command?.action === 'quotaStatus';
    checkMaryQuotaCircuit();
    const user = verifyPlayer(payload.idToken);
    verifiedUser = user; trustedMaryUsage(user);
    if (quotaQuery) {
      if (!isDeveloper(user)) throw new GameError('permission-denied', '僅開發者可以查看服務用量。');
      if (!payload.command || Array.isArray(payload.command) || Object.keys(payload.command).length !== 1)
        throw new GameError('invalid-argument', '用量查詢只接受 quotaStatus 操作。');
      maryQuotaSummaryRequested = true;
      return { ok: true, data: null };
    }
    const admin = ['moderate','adminGrant'].includes(payload.command?.action);
    if (admin && !isDeveloper(user)) throw new GameError('permission-denied', '僅開發者可以管理帳號。');
    const command = admin ? validateAdminCommand(payload.command) : validateCommand(payload.command);
    observedAction = command.action;
    reserveMaryBudget(command, admin);
    if(command.action==='findPlayers') {
      const cache=CacheService.getScriptCache(),key='gift-search:'+user.uid,last=Number(cache.get(key)||0);
      if(Date.now()-last<700)throw new GameError('resource-exhausted','搜尋太快，請稍候再試。');
      cache.put(key,String(Date.now()),10);
    }
    beginMaryStorage(admin||command.action==='gift');
    if (admin) {
      if (command.action === 'adminGrant') {
        const previous = databaseRequest('/adminAudit/' + command.requestId);
        // Batch issuance is infrequent and bounded; no polling or per-player fetches.
        const players = previous ? null : databaseRequest('/players');
        const planned = planAdminGrant(players, command, user, previous, Date.now());
        if (!planned.duplicate) {
          const updates = { ['adminAudit/' + command.requestId]: planned.receipt };
          for (const [uid, record] of Object.entries(planned.records)) {
            updates['monitorPlayers/' + uid] = monitorProjection(record, null, planned.events[uid]);
            updates['players/' + uid] = record;
            updates['leaderboard/' + uid + '/credits'] = record.game.credits;
            updates['leaderboard/' + uid + '/revision'] = record.revision;
            updates['auditEvents/' + uid + '/' + command.requestId] = planned.events[uid];
          }
          databaseRequest('/', 'patch', updates);
        }
        return { ok: true, data: planned.receipt };
      }
      const target = command.args.targetUid;
      const [previous, current] = databaseReadMany(['/adminAudit/' + command.requestId, '/players/' + target]);
      const planned = planModeration(current, command, user, previous, Date.now());
      if (!planned.duplicate) {
        const projection = monitorProjection(planned.record, null, planned.event);
        databaseRequest('/', 'patch', {
          ['players/' + target]: planned.record,
          ['monitorPlayers/' + target]: projection,
          ['auditEvents/' + target + '/' + command.requestId]: planned.event,
          ['adminAudit/' + command.requestId]: planned.receipt,
        });
      }
      return { ok: true, data: planned.receipt };
    }
    const paths = ['/serviceStatus', '/players/' + user.uid];
    if (command.action === 'gift') paths.push('/giftTransfers/' + user.uid + '/' + command.requestId,
      '/players/' + command.args.recipientUid, '/leaderboard/' + command.args.recipientUid);
    // Root-batch gifts and public searches keep authoritative service reads.
    const [status, current, ledger, receiver, recipientRanking] = ['gift','findPlayers'].includes(command.action)?databaseReadMany(paths):readMaryGameInputs(user.uid);
    if (status?.gameEnabled !== true && !(status?.developerTesting === true && isDeveloper(user))) throw new GameError('unavailable', status?.message || '安全維護中，存檔已保留。');
    if (command.action === 'checkIn' && status?.dailyCheckInEnabled !== true) throw new GameError('unavailable', '每日打卡尚未開放，請稍後再試。');
    if (['gift', 'findPlayers'].includes(command.action) && status?.giftsEnabled !== true) throw new GameError('unavailable', '贈送功能尚未開放，請稍後再試。');
    assertAccountActive(current);
    if (command.action === 'findPlayers') {
      readAccount(current);
      // Only public directory search remains; it must not stall score writes.

      return { ok: true, data: searchGiftPlayers(giftSearchDirectory(), command.args.query, command.args.offset, user.uid) };
    }
    if (command.action === 'gift') {
      const { recipientUid } = command.args;
      const gift = planGift(current, receiver, command, user, recipientRanking, ledger, Date.now());
      if (!gift.duplicate) {
        const updates = {};
        updates['monitorPlayers/' + user.uid] = monitorProjection(gift.sender, rankingEntry(user, gift.sender), gift.sentEvent, user);
        updates['monitorPlayers/' + recipientUid] = monitorProjection(gift.receiver, recipientRanking, gift.receivedEvent);
        updates['players/' + user.uid] = gift.sender;
        updates['players/' + recipientUid] = gift.receiver;
        updates['leaderboard/' + user.uid] = rankingEntry(user, gift.sender);
        updates['leaderboard/' + recipientUid] = { ...(recipientRanking || publicPlayer(recipientUid)), credits: gift.receiver.game.credits, revision: gift.receiver.revision };
        updates['auditEvents/' + user.uid + '/' + gift.result.id] = gift.sentEvent;
        updates['auditEvents/' + recipientUid + '/' + gift.result.id] = gift.receivedEvent;
        updates['monitorTransfers/' + user.uid + '/' + gift.result.id] = gift.sentEvent;
        updates['monitorTransfers/' + recipientUid + '/' + gift.result.id] = gift.receivedEvent;
        updates['giftTransfers/' + user.uid + '/' + command.requestId] = gift.ledger;
        databaseRequest('/', 'patch', updates);
      }
      const record = gift.sender, receipt = record.engine.receipts?.[command.requestId];
      return { ok: true, data: { state: readAccount(record), revision: record.revision, readyInMs: Math.max(0, record.engine.lockedUntil - Date.now()),
        result: gift.result, duplicate: gift.duplicate, receiptRevision: gift.receiptRevision,
        onlyIncomingGifts: onlyGiftRevisions(record, gift.receiptRevision, receipt?.giftRevision) } };
    }
    const applied = applyCommand(current, command, user, {
      now: Date.now(), draw: max=>serverRandom(max), roundId: Utilities.getUuid(),
    });
    const record = applied.record;
    if (!applied.duplicate) {
      // Rules verify the account version and commit scores + projections atomically.
      const updates = {};
      const ranking = rankingEntry(user, record), previousProfile = current?.monitorMeta?.profile;
      updates['monitorPlayers/' + user.uid] = monitorProjection(record, ranking, record.engine.lastEvent, user);
      updates['players/' + user.uid] = record;
      // Guess/bonus-only events do not change the public ranking. Avoid broadcasting
      // a revision-only update to every player with the leaderboard open.
      if (command.action === 'open' || current?.game?.credits !== record.game.credits || !previousProfile ||
          ['name','photoURL','country'].some(key => previousProfile[key] !== ranking[key])) updates['leaderboard/' + user.uid] = ranking;
      updates['auditEvents/' + user.uid + '/' + command.requestId] = record.engine.lastEvent;
      databaseRequest('/', 'patch', updates);
    }
    return { ok: true, data: { state: readAccount(record), revision: record.revision,
      readyInMs: Math.max(0, record.engine.lockedUntil - Date.now()),
      result: applied.result, duplicate: applied.duplicate, receiptRevision: applied.receiptRevision,
      onlyIncomingGifts: onlyGiftRevisions(record, applied.receiptRevision, record.engine.receipts[command.requestId].giftRevision) } };
  } catch (error) {
    // Only actual UrlFetch exceptions are classified by maryFetch wrappers.
    // Malformed client input cannot manufacture an owner-wide quota outage.
    // Rejections have no monetary writes left; telemetry must not hold the queue.
    if (lock?.hasLock()) { lock.releaseLock(); lock = null; }
    const known = error instanceof GameError;
    // Aggregate only authenticated validation failures. Retries, stale revisions,
    // outages and high winnings are not treated as proof of cheating.
    if (!quotaQuery && verifiedUser && known && ['invalid-argument', 'already-exists', 'permission-denied', 'failed-precondition'].includes(error.code)) {
      try {
        const cache = CacheService.getScriptCache(), key = 'monitor-reject:' + verifiedUser.uid, now = Date.now();
        let counts = JSON.parse(cache.get(key) || 'null');
        if (!counts || now - counts.since >= 3600000) counts = { since: now, count: 0, published: 0 };
        counts.count++; counts.lastAt = now; counts.code = error.code; counts.action = observedAction || 'invalid';
        if (now - counts.published >= 30000 || [5,20,100].includes(counts.count)) {
          counts.published = now;
          databaseRequest('/monitorAlerts/' + verifiedUser.uid, 'put', counts);
        }
        cache.put(key, JSON.stringify(counts), 3600);
      } catch { /* Observability must never turn a rejection into an accepted operation. */ }
    }
    return { ok: false, error: { code: known ? error.code : 'internal', message: known ? error.message : '伺服器暫時無法回覆，請重試同一操作；不會重複領分。',
      ...(known&&error.reason==='google-urlfetch-daily'?{reason:error.reason,scope:error.scope,retryAfterMs:error.retryAfterMs}:{}) } };
  } finally {
    maryBatchSnapshot=null;if(lock?.hasLock())lock.releaseLock();
    // Quota bookkeeping failures must never replace an already committed reply.
    try {finishMaryBudget();} catch {}
    try {finishMaryQuotaProbe();} catch {}
  }
}
function doGet() { return backendJson({ service: 'small-mary-secure-game', version: 3, storage: 'atomic-rules-v2', usageVersion: 1, quotaMonitorVersion: 2 }); }
