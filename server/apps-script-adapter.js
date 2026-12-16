// This adapter runs only in Apps Script. No owner credentials are returned.
const DATABASE_URL = 'https://small-mary-vincenttuan-default-rtdb.asia-southeast1.firebasedatabase.app';
const MAX_ACTIONS_PER_DAY = 3500;

function backendJson(value) { return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON); }
function databaseRequest(path, method, data) {
  const response = UrlFetchApp.fetch(DATABASE_URL + path + '.json', {
    method: method || 'get', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    ...(data === undefined ? {} : { payload: JSON.stringify(data) }),
  });
  if (response.getResponseCode() < 200 || response.getResponseCode() >= 300) throw new GameError('unavailable', '雲端存檔暫時無法存取。');
  return JSON.parse(response.getContentText());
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
  // Google validates the Firebase token against this project's API key.
  const response = UrlFetchApp.fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + FIREBASE_API_KEY, {
    method: 'post', contentType: 'application/json', payload: JSON.stringify({ idToken }), muteHttpExceptions: true,
  });
  if (response.getResponseCode() !== 200) throw new GameError('unauthenticated', 'Google 登入已失效，請重新登入。');
  const user = JSON.parse(response.getContentText()).users?.[0];
  if (!user || user.disabled || !user.emailVerified || !user.providerUserInfo?.some(p => p.providerId === 'google.com') || !/^[A-Za-z0-9_-]{1,128}$/.test(user.localId)) throw new GameError('unauthenticated', '請使用已驗證的 Google 帳號。');
  // Claims are examined only after Google has verified the complete token.
  const claims = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(idToken.split('.')[1])).getDataAsString());
  if (claims.aud !== 'small-mary-vincenttuan' || claims.iss !== 'https://securetoken.google.com/small-mary-vincenttuan' ||
      claims.sub !== user.localId || claims.exp * 1000 <= Date.now() || claims.firebase?.sign_in_provider !== 'google.com') throw new GameError('unauthenticated', '登入來源不正確。');
  return { uid: user.localId, email: user.email, emailVerified: true, displayName: user.displayName || '玩家', photoURL: user.photoUrl || '', providerData: [{ providerId: 'google.com' }] };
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
function doPost(event) {
  let lock;
  try {
    const body = event?.postData?.contents || '';
    if (body.length > 16000) throw new GameError('invalid-argument', '請求過大。');
    const payload = JSON.parse(body);
    if (Object.keys(payload).some(key => !['idToken', 'command'].includes(key))) throw new GameError('invalid-argument', '請求格式錯誤。');
    const command = validateCommand(payload.command);
    const user = verifyPlayer(payload.idToken);
    lock = LockService.getScriptLock();
    if (!lock.tryLock(5000)) throw new GameError('resource-exhausted', '目前較忙，請稍後重試同一操作。');
    const status = databaseRequest('/serviceStatus');
    if (status?.gameEnabled !== true && !(status?.developerTesting === true && isDeveloper(user))) throw new GameError('unavailable', status?.message || '安全維護中，存檔已保留。');
    if (command.action === 'checkIn' && status?.dailyCheckInEnabled !== true) throw new GameError('unavailable', '每日打卡尚未開放，請稍後再試。');
    if (['gift', 'findPlayers'].includes(command.action) && status?.giftsEnabled !== true) throw new GameError('unavailable', '贈送功能尚未開放，請稍後再試。');
    const properties = PropertiesService.getScriptProperties();
    const day = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd');
    const usage = JSON.parse(properties.getProperty('DAILY_USAGE') || '{}');
    const used = usage.day === day ? usage.count : 0;
    const cost = command.action === 'gift' ? 3 : 1;
    if (used + cost > MAX_ACTIONS_PER_DAY) throw new GameError('resource-exhausted', '今日免費服務額度已達上限，明日再試；積分已保留。');
    properties.setProperty('DAILY_USAGE', JSON.stringify({ day, count: used + cost }));
    const current = databaseRequest('/players/' + user.uid);
    if (command.action === 'findPlayers') {
      readAccount(current);
      const cache = CacheService.getScriptCache(), key = 'gift-search:' + user.uid;
      const last = Number(cache.get(key) || 0);
      if (Date.now() - last < 700) throw new GameError('resource-exhausted', '搜尋太快，請稍候再試。');
      cache.put(key, String(Date.now()), 10);
      return backendJson({ ok: true, data: searchGiftPlayers(giftSearchDirectory(), command.args.query, command.args.offset, user.uid) });
    }
    if (command.action === 'gift') {
      const { recipientUid } = command.args;
      const ledger = databaseRequest('/giftTransfers/' + user.uid + '/' + command.requestId);
      const receiver = ledger ? null : databaseRequest('/players/' + recipientUid);
      const recipientRanking = ledger ? null : databaseRequest('/leaderboard/' + recipientUid);
      const gift = planGift(current, receiver, command, user, recipientRanking, ledger, Date.now());
      if (!gift.duplicate) {
        const updates = {};
        updates['players/' + user.uid] = gift.sender;
        updates['players/' + recipientUid] = gift.receiver;
        updates['leaderboard/' + user.uid] = rankingEntry(user, gift.sender);
        updates['leaderboard/' + recipientUid] = { ...(recipientRanking || publicPlayer(recipientUid)), credits: gift.receiver.game.credits, revision: gift.receiver.revision };
        updates['auditEvents/' + user.uid + '/' + gift.result.id] = gift.sentEvent;
        updates['auditEvents/' + recipientUid + '/' + gift.result.id] = gift.receivedEvent;
        updates['giftTransfers/' + user.uid + '/' + command.requestId] = gift.ledger;
        databaseRequest('/', 'patch', updates);
      }
      const record = gift.sender, receipt = record.engine.receipts?.[command.requestId];
      return backendJson({ ok: true, data: { state: readAccount(record), revision: record.revision, readyInMs: Math.max(0, record.engine.lockedUntil - Date.now()),
        result: gift.result, duplicate: gift.duplicate, receiptRevision: gift.receiptRevision,
        onlyIncomingGifts: onlyGiftRevisions(record, gift.receiptRevision, receipt?.giftRevision) } });
    }
    const applied = applyCommand(current, command, user, {
      now: Date.now(), draw: serverRandom(command.action === 'guess' ? 10 : 24), roundId: Utilities.getUuid(),
    });
    const record = applied.record;
    if (!applied.duplicate) {
      // One atomic multi-location PATCH: wallet, ranking and audit cannot diverge.
      const updates = {};
      updates['players/' + user.uid] = record;
      updates['leaderboard/' + user.uid] = rankingEntry(user, record);
      updates['auditEvents/' + user.uid + '/' + command.requestId] = record.engine.lastEvent;
      databaseRequest('/', 'patch', updates);
    }
    return backendJson({ ok: true, data: { state: readAccount(record), revision: record.revision,
      readyInMs: Math.max(0, record.engine.lockedUntil - Date.now()),
      result: applied.result, duplicate: applied.duplicate, receiptRevision: applied.receiptRevision,
      onlyIncomingGifts: onlyGiftRevisions(record, applied.receiptRevision, record.engine.receipts[command.requestId].giftRevision) } });
  } catch (error) {
    const known = error instanceof GameError;
    return backendJson({ ok: false, error: { code: known ? error.code : 'internal', message: known ? error.message : '伺服器暫時無法回覆，請重試同一操作；不會重複領分。' } });
  } finally { if (lock?.hasLock()) lock.releaseLock(); }
}
function doGet() { return backendJson({ service: 'small-mary-secure-game', version: 2 }); }
