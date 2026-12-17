import { GameError } from './engine.js';
import { isDeveloper, readAccount } from '../js/account-state.js';

export function validateAdminCommand(command) {
  if (!command || Array.isArray(command) || Object.keys(command).sort().join(',') !== 'action,args,requestId' ||
      !['moderate','adminGrant'].includes(command.action) || typeof command.requestId !== 'string' || !/^[A-Za-z0-9_-]{16,80}$/.test(command.requestId)) throw new GameError('invalid-argument', '管理操作格式錯誤。');
  const a = command.args;
  if (command.action === 'adminGrant') {
    if (!a || Object.keys(a).sort().join(',') !== 'amount,reason,recipientUids' ||
        !Number.isSafeInteger(a.amount) || a.amount < 50 || a.amount > 1000 || a.amount % 50 ||
        typeof a.reason !== 'string' || a.reason.trim().length < 2 || a.reason.length > 200 ||
        !Array.isArray(a.recipientUids) || a.recipientUids.length < 1 || a.recipientUids.length > 500 ||
        new Set(a.recipientUids).size !== a.recipientUids.length ||
        !a.recipientUids.every(uid => typeof uid === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(uid))) throw new GameError('invalid-argument', '每人限 50～1,000 分、50 的倍數，每批最多 500 位不同玩家。');
    return command;
  }
  if (!a || Object.keys(a).sort().join(',') !== 'expectedVersion,reason,suspended,targetUid' ||
      typeof a.targetUid !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(a.targetUid) ||
      typeof a.suspended !== 'boolean' || typeof a.reason !== 'string' || a.reason.trim().length < 2 || a.reason.length > 200 ||
      !Number.isSafeInteger(a.expectedVersion) || a.expectedVersion < 0) throw new GameError('invalid-argument', '請指定玩家、目前管理版本及 2～200 字原因。');
  return command;
}

export function planAdminGrant(players, command, user, previous, now) {
  if (!isDeveloper(user)) throw new GameError('permission-denied', '僅開發者可以發分。');
  validateAdminCommand(command);
  if (command.action !== 'adminGrant') throw new GameError('invalid-argument', '發分操作錯誤。');
  const fingerprint = JSON.stringify([command.action, command.args]);
  if (previous) {
    if (previous.fingerprint !== fingerprint || previous.actorUid !== user.uid) throw new GameError('already-exists', '管理操作編號已使用。');
    return { duplicate: true, receipt: previous };
  }
  const records = {}, events = {}, { amount, reason, recipientUids } = command.args;
  for (const uid of recipientUids) {
    const current = players[uid];
    if (!current?.game) throw new GameError('not-found', '收件帳號不存在，整批未發放。');
    readAccount(current);
    if (current.moderation?.suspended) throw new GameError('failed-precondition', '名單包含已暫停帳號，整批未發放；請重新選擇。');
    const game = { ...current.game, credits: current.game.credits + amount }, revision = current.revision + 1;
    const giftRevision = (current.engine?.giftRevision || 0) + 1;
    if (![game.credits + game.bonus + game.reservedBet, revision, giftRevision].every(Number.isSafeInteger)) throw new GameError('out-of-range', '有帳號超過安全計分上限，整批未發放。');
    const event = { requestId: command.requestId, action: 'admin-grant', at: now, revision, actorUid: user.uid, reason: reason.trim(),
      before: { credits: current.game.credits, bonus: game.bonus, reservedBet: game.reservedBet },
      after: { credits: game.credits, bonus: game.bonus, reservedBet: game.reservedBet }, result: { amount } };
    // External credit revision preserves confirmation of an in-flight game.
    records[uid] = { ...current, game, revision, ...(current.engine ? { engine: { ...current.engine, giftRevision } } : {}) };
    events[uid] = event;
  }
  return { duplicate: false, records, events, receipt: { action: 'adminGrant', requestId: command.requestId, actorUid: user.uid,
    at: now, amount, total: amount * recipientUids.length, recipientUids, reason: reason.trim(), fingerprint } };
}

export function planModeration(current, command, user, previous, now) {
  if (!isDeveloper(user)) throw new GameError('permission-denied', '僅開發者可以管理帳號。');
  validateAdminCommand(command);
  if (command.action !== 'moderate') throw new GameError('invalid-argument', '帳號管理操作錯誤。');
  const fingerprint = JSON.stringify(command.args), a = command.args;
  if (previous) {
    if (previous.fingerprint !== fingerprint || previous.actorUid !== user.uid) throw new GameError('already-exists', '管理操作編號已使用。');
    return { duplicate: true, receipt: previous };
  }
  if (a.targetUid === user.uid || current?.monitorMeta?.developer) throw new GameError('failed-precondition', '不能暫停開發者帳號。');
  if (!current?.game) throw new GameError('not-found', '玩家帳號不存在。');
  readAccount(current);
  if ((current.moderation?.version || 0) !== a.expectedVersion) throw new GameError('revision-conflict', '帳號管理狀態已變更，請重新確認。');
  const moderation = { suspended: a.suspended, reason: a.reason.trim(), at: now, actorUid: user.uid,
    version: a.expectedVersion + 1, requestId: command.requestId };
  const record = { ...current, revision: current.revision + 1, moderation };
  const receipt = { ...moderation, fingerprint, targetUid: a.targetUid, revision: record.revision };
  const event = { action: a.suspended ? 'suspend' : 'resume', requestId: command.requestId, at: now,
    revision: record.revision, reason: moderation.reason, actorUid: user.uid };
  return { duplicate: false, record, receipt, event };
}

export function newSources(record) {
  const baseline = record.monitorMeta?.accountingBaseline || record.engine?.baseline || {credits:record.initialCredits ?? 500,at:0,legacy:true};
  return { baseline: baseline.credits,
    legacy: baseline.legacy === true, gameNet: 0, collected: 0, spent: 0, refunded: 0,
    sent: 0, received: 0, sentCount: 0, receivedCount: 0, daily: 0, developerRefill: 0, adminGranted: 0, adminGrantCount: 0,
    campaigns: Object.values(record.rewards || {}).reduce((n, r) => n + (Number.isSafeInteger(r.amount) && (r.at || Infinity) > baseline.at ? r.amount : 0), 0) };
}
export function addSourceEvent(sources, event) {
  if (!event?.before || !event.after) return sources;
  if (event.action === 'admin-reopening-grant') return sources; // Campaign receipts counted separately.
  const s = { ...sources }, delta = event.after.credits - event.before.credits;
  if (!Number.isSafeInteger(delta)) return s;
  const refill = event.refill ? 500 : 0;
  s.developerRefill += refill;
  if (event.action === 'gift-send') { s.sent += -delta; s.sentCount++; }
  else if (event.action === 'gift-receive') { s.received += delta; s.receivedCount++; }
  else if (event.action === 'checkIn') s.daily += delta - refill;
  else if (event.action === 'admin-grant') { s.adminGranted = (s.adminGranted || 0) + delta; s.adminGrantCount = (s.adminGrantCount || 0) + 1; }
  else {
    const net = delta - refill; s.gameNet += net;
    if (event.action === 'collect') s.collected += net;
    else if (net < 0) s.spent += -net;
    else if (event.action === 'clear') s.refunded += net;
  }
  return s;
}

// Only trusted backend events enter this projection; no extra database reads.
export function monitorProjection(record, profile, event = null, user = null) {
  const old = record.monitorMeta || {}, now = event?.at || old.lastActivity || record.engine?.lastActionAt || record.createdAt;
  const events = [...(old.events || [])];
  const fresh = event && !events.some(e => e.requestId === event.requestId && e.action === event.action);
  if (fresh) events.push(event);
  const sources = fresh ? addSourceEvent(old.sources || newSources(record), event) : old.sources || newSources(record);
  const accounted = sources.baseline + sources.gameNet + sources.received - sources.sent + sources.daily + sources.developerRefill + sources.campaigns + (sources.adminGranted || 0);
  const unexplained = record.game.credits - accounted;
  const window = old.window && now - old.window.start < 60000 ? { ...old.window } : { start: now, actions: 0, gifts: 0 };
  if (event && !['suspend', 'resume', 'open'].includes(event.action)) window.actions++;
  if (event?.action === 'gift-send') window.gifts++;
  const roundActions = ['playSelection', 'spinSelection', 'spin', 'continuePlay', 'settle', 'guess'];
  const lastRound = event && roundActions.includes(event.action) ? event : old.lastRound || null;
  const developer = user ? isDeveloper(user) : old.developer === true;
  record.monitorMeta = { events: events.slice(-20), window, lastActivity: now, lastRound, developer, sources,
    accountingBaseline: old.accountingBaseline || record.engine?.baseline || { credits: sources.baseline, at: 0, legacy: true },
    profile: profile || old.profile || { name: '玩家', photoURL: '' } };
  const risk = [];
  if (window.actions >= 60) risk.push('一分鐘內操作達 60 次，需人工查看');
  if (window.gifts >= 5) risk.push('一分鐘內贈送達 5 次，需人工查看');
  if (event?.after && ['credits', 'bonus', 'reservedBet'].some(k => event.after[k] !== record.game[k])) risk.push('交易紀錄與存檔不一致，需檢查系統');
  if (unexplained !== 0) risk.push('歷史紀錄有未對帳差額，需查證，不能據此判定作弊');
  return { ...record.monitorMeta.profile, credits: record.game.credits, bonus: record.game.bonus,
    bets: record.game.bets, reservedBet: record.game.reservedBet, pending: !!record.game.pending,
    lockedUntil: record.engine?.lockedUntil || 0, revision: record.revision, lastActivity: now,
    lastRound, latest: event || events.at(-1) || null, events: events.slice(-20), risk, developer,
    sources: { ...sources, unexplained }, moderation: record.moderation || { suspended: false, version: 0 } };
}

// Editor-only bootstrap: never exposed through doPost; preserves every balance.
function initializeMonitor() {
  try {
    beginMaryStorage(true);
    const players = databaseRequest('/players') || {}, profiles = databaseRequest('/leaderboard') || {}, audit = databaseRequest('/auditEvents') || {}, updates = {};
    for (const [uid, record] of Object.entries(players)) {
      if (!record?.game) continue;
      const events = Object.values(audit[uid] || {}).sort((a,b) => a.revision - b.revision || a.at - b.at);
      const accountingBaseline = record.monitorMeta?.accountingBaseline || record.engine?.baseline || {
        credits: record.game.credits - events.reduce((n,e)=>n+(e.before&&e.after ? e.after.credits-e.before.credits : 0),0), at:0, legacy:true };
      record.monitorMeta = { ...(record.monitorMeta || {}), accountingBaseline };
      record.monitorMeta = { ...record.monitorMeta, sources: events.filter(e=>e.at >= accountingBaseline.at).reduce(addSourceEvent, newSources(record)), events: events.slice(-20),
        lastActivity: events.at(-1)?.at || record.engine?.lastActionAt || record.createdAt,
        lastRound: events.filter(e => ['playSelection', 'spinSelection', 'spin', 'continuePlay', 'settle', 'guess'].includes(e.action)).at(-1) || null };
      // Every canonical mutation advances revision, including editor metadata.
      // A late gameplay PATCH must not overwrite a newer bootstrap snapshot.
      record.revision++;
      if(!Number.isSafeInteger(record.revision))throw new GameError('out-of-range','帳戶版本已達上限。');
      updates['players/' + uid + '/revision'] = record.revision;
      updates['leaderboard/' + uid + '/revision'] = record.revision;
      updates['monitorPlayers/' + uid] = monitorProjection(record, profiles[uid]);
      for (const [key, event] of Object.entries(audit[uid] || {})) if (['gift-send','gift-receive'].includes(event.action)) updates['monitorTransfers/' + uid + '/' + key] = event;
      updates['players/' + uid + '/monitorMeta'] = record.monitorMeta;
    }
    updates['serviceStatus/monitorEnabled'] = true;
    databaseRequest('/', 'patch', updates);
    console.log('Monitoring initialized; balances unchanged; players: ' + Object.keys(players).length);
  } finally { maryBatchSnapshot=null; }
}
