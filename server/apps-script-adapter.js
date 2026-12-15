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
    const properties = PropertiesService.getScriptProperties();
    const day = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd');
    const usage = JSON.parse(properties.getProperty('DAILY_USAGE') || '{}');
    const used = usage.day === day ? usage.count : 0;
    if (used >= MAX_ACTIONS_PER_DAY) throw new GameError('resource-exhausted', '今日免費服務額度已達上限，明日再試；餘額已保留。');
    properties.setProperty('DAILY_USAGE', JSON.stringify({ day, count: used + 1 }));
    const current = databaseRequest('/players/' + user.uid);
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
      result: applied.result, duplicate: applied.duplicate, receiptRevision: applied.receiptRevision } });
  } catch (error) {
    const known = error instanceof GameError;
    return backendJson({ ok: false, error: { code: known ? error.code : 'internal', message: known ? error.message : '伺服器暫時無法回覆，請重試同一操作；不會重複領分。' } });
  } finally { if (lock?.hasLock()) lock.releaseLock(); }
}
function doGet() { return backendJson({ service: 'small-mary-secure-game', version: 2 }); }
