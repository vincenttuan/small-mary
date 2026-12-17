import { readAccount } from '../js/account-state.js';
import { GameError, validateCommand, assertAccountActive } from './engine.js';

const giftFail = (code, message) => { throw new GameError(code, message); };
export function publicPlayer(uid, profile = {}) {
  profile = profile || {};
  const name = String(profile.name || '').trim().slice(0, 40);
  const photoURL = String(profile.photoURL || '').slice(0, 2048);
  return { uid, name: name && !name.includes('@') ? name : '玩家',
    photoURL: /^https:\/\/[a-zA-Z0-9.-]+\.(googleusercontent|ggpht)\.com\//.test(photoURL) ? photoURL : '' };
}
export function searchGiftPlayers(profiles, query, offset, ownUid) {
  const term = query.normalize('NFKC').trim().toLowerCase();
  const matches = profiles.filter(p => p.uid !== ownUid &&
    (!term || p.name.normalize('NFKC').toLowerCase().includes(term) || p.uid.toLowerCase().includes(term)))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant') || a.uid.localeCompare(b.uid));
  return { players: matches.slice(offset, offset + 20), hasMore: matches.length > offset + 20, offset };
}
function withGiftReceipt(record, receipt) {
  const recent = Object.entries(record.giftReceipts || {}).sort((a, b) => a[1].revision - b[1].revision).slice(-19);
  return { ...Object.fromEntries(recent), [receipt.id]: receipt };
}
// Runs under the same ScriptLock as ALL game writes. The caller commits both
// accounts, both rankings, both audits and the permanent ledger in ONE PATCH.
export function planGift(sender, receiver, command, user, recipientProfile, ledger, now) {
  validateCommand(command);
  assertAccountActive(sender);
  assertAccountActive(receiver);
  if (command.action !== 'gift') giftFail('invalid-argument', '贈送操作錯誤。');
  const fingerprint = JSON.stringify([command.action, command.args, command.revision]);
  if (ledger) {
    if (ledger.fingerprint !== fingerprint || ledger.senderUid !== user.uid) giftFail('already-exists', '同一操作編號不能更改內容。');
    readAccount(sender);
    return { duplicate: true, sender, result: ledger.result, receiptRevision: ledger.senderRevision };
  }
  const { recipientUid, amount } = command.args;
  if (recipientUid === user.uid) giftFail('invalid-argument', '不能贈送給自己。');
  if (!sender || sender.engine?.version !== 2 || !receiver || receiver.engine?.version !== 2) giftFail('failed-precondition', '雙方須先登入遊戲建立安全存檔。');
  if (sender.engine.receipts?.[command.requestId]) giftFail('already-exists', '操作編號已使用，請重新操作。');
  const from = readAccount(sender), to = readAccount(receiver);
  if (sender.revision !== command.revision) giftFail('revision-conflict', '已核對最新積分，原贈送版本已過期；請重新確認。');
  if (now - sender.engine.lastActionAt < 100) giftFail('resource-exhausted', '操作太快，請稍後重試。');
  if (now < sender.engine.lockedUntil || from.pending || from.bonus || from.reservedBet || from.bets.some(Boolean)) giftFail('failed-precondition', '請先完成本局、收分或清除押注，再贈送。');
  if (amount > from.credits) giftFail('failed-precondition', '可用分數不足，請調整贈送分數。');
  const senderRevision = sender.revision + 1, receiverRevision = receiver.revision + 1;
  const incoming = (receiver.engine.giftRevision || 0) + 1;
  if (![senderRevision, receiverRevision, incoming, to.credits + amount + to.bonus + to.reservedBet].every(Number.isSafeInteger)) giftFail('out-of-range', '分數已達安全計分上限。');
  const source = publicPlayer(user.uid, { name: user.displayName });
  const target = publicPlayer(recipientUid, recipientProfile);
  const id = `gift:${user.uid}:${command.requestId}`;
  const common = { id, amount, at: now, senderUid: user.uid, senderName: source.name, recipientUid, recipientName: target.name };
  const sent = { ...common, direction: 'sent', beforeCredits: from.credits, afterCredits: from.credits - amount, revision: senderRevision };
  const received = { ...common, direction: 'received', beforeCredits: to.credits, afterCredits: to.credits + amount, revision: receiverRevision };
  const result = { kind: 'gift', ...sent };
  const receipts = Object.fromEntries(Object.entries(sender.engine.receipts || {}).sort((a,b) => a[1].revision-b[1].revision).slice(-31));
  receipts[command.requestId] = { fingerprint, result, revision: senderRevision, giftRevision: sender.engine.giftRevision || 0 };
  const sentEvent = { action: 'gift-send', requestId: command.requestId, at: now, revision: senderRevision,
    before: { credits: from.credits, bonus: from.bonus, reservedBet: from.reservedBet },
    after: { credits: sent.afterCredits, bonus: from.bonus, reservedBet: from.reservedBet }, result };
  const receivedEvent = { action: 'gift-receive', requestId: command.requestId, at: now, revision: receiverRevision,
    before: { credits: to.credits, bonus: to.bonus, reservedBet: to.reservedBet },
    after: { credits: received.afterCredits, bonus: to.bonus, reservedBet: to.reservedBet }, result: received };
  const senderRecord = { ...sender, revision: senderRevision, game: { ...sender.game, credits: sent.afterCredits },
    giftReceipts: withGiftReceipt(sender, sent), engine: { ...sender.engine, receipts, lastActionAt: now, lastEvent: sentEvent } };
  const receiverRecord = { ...receiver, revision: receiverRevision, game: { ...receiver.game, credits: received.afterCredits },
    giftReceipts: withGiftReceipt(receiver, received), engine: { ...receiver.engine, giftRevision: incoming } };
  return { duplicate: false, sender: senderRecord, receiver: receiverRecord, result, sentEvent, receivedEvent,
    receiptRevision: senderRevision, ledger: { ...common, fingerprint, senderRevision, receiverRevision, result } };
}
