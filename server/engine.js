import { openAccount, readAccount, isDeveloper } from '../js/account-state.js';
import { BOARD, placeBet, selectBets, clearBets, repeatBets, startSpin, settleSpin, guess, collect, restoreState } from '../js/core.js';
import { taipeiDay, dailyReceipt, DAILY_POINTS } from '../js/daily-check-in.js';

export const RUN_MS = 5852;
export class GameError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
export function assertAccountActive(record) {
  if (record?.moderation?.suspended === true) throw new GameError('permission-denied', '帳號已暫停：' + (record.moderation.reason || '請聯絡管理員。'));
}
const fail = (code, message) => { throw new GameError(code, message); };
const specs = { open: [], checkIn: [], gift: ['recipientUid', 'amount'], findPlayers: ['query', 'offset'], bet: ['index'], clear: [], repeat: [], spin: [], spinSelection: ['bets'], playSelection: ['bets'], continuePlay: ['id', 'step'], settle: ['id', 'step'], guess: ['choice'], collect: [], sound: ['enabled'] };
export function identityFromAuth(auth) {
  if (!auth?.uid || auth.token?.firebase?.sign_in_provider !== 'google.com' || auth.token.email_verified !== true) {
    fail('unauthenticated', '請使用已驗證的 Google 帳號登入。');
  }
  return { uid: auth.uid, email: auth.token.email, emailVerified: true,
    displayName: auth.token.name || '玩家', photoURL: auth.token.picture || '', providerData: [{ providerId: 'google.com' }] };
}
export function validateCommand(command) {
  if (!command || typeof command !== 'object' || Array.isArray(command) ||
      Object.keys(command).some(key => !['action', 'args', 'requestId', 'revision'].includes(key))) fail('invalid-argument', '操作格式錯誤。');
  const { action, args, requestId, revision } = command;
  if (!Object.hasOwn(specs, action) || typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{16,80}$/.test(requestId) ||
      !args || typeof args !== 'object' || Array.isArray(args) ||
      Object.keys(args).length !== specs[action].length || Object.keys(args).some(key => !specs[action].includes(key))) fail('invalid-argument', '操作參數不正確。');
  if (action !== 'open' && (!Number.isSafeInteger(revision) || revision < 0)) fail('invalid-argument', '缺少存檔版本。');
  if (action === 'gift' && (typeof args.recipientUid !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(args.recipientUid) || !Number.isSafeInteger(args.amount) || args.amount < 50 || args.amount % 50 !== 0)) fail('invalid-argument', '贈送分數須為 50 的倍數，並選擇有效玩家。');
  if (action === 'findPlayers' && (typeof args.query !== 'string' || args.query.length > 40 || !Number.isSafeInteger(args.offset) || args.offset < 0 || args.offset > 100000 || args.offset % 20 !== 0)) fail('invalid-argument', '搜尋條件不正確。');
  if (action === 'bet' && (!Number.isInteger(args.index) || args.index < 0 || args.index > 7)) fail('invalid-argument', '押注圖案錯誤。');
  if (['spinSelection', 'playSelection'].includes(action) && (!Array.isArray(args.bets) || args.bets.length !== 8 || !args.bets.every(n => Number.isInteger(n) && n >= 0 && n <= 99))) fail('invalid-argument', '押注次數錯誤。');
  if (action === 'guess' && !['big', 'small'].includes(args.choice)) fail('invalid-argument', '請選擇大或小。');
  if (action === 'sound' && typeof args.enabled !== 'boolean') fail('invalid-argument', '音效設定錯誤。');
  if (['settle', 'continuePlay'].includes(action) && (typeof args.id !== 'string' || args.id.length > 100 || !Number.isSafeInteger(args.step) || args.step < 0)) fail('invalid-argument', '局號錯誤。');
  return command;
}
export function applyCommand(current, command, user, { now = Date.now(), draw, roundId } = {}) {
  validateCommand(command);
  assertAccountActive(current);
  if (['gift', 'findPlayers'].includes(command.action)) fail('invalid-argument', '此操作必須由專用後端處理。');
  const { action, args, requestId } = command;
  const fingerprint = JSON.stringify([action, args, command.revision ?? null]);
  if (current === null && action !== 'open') fail('failed-precondition', '請先登入建立存檔。');
  const original = current === null ? openAccount(null, now) : current;
  const oldEngine = original.engine?.version === 2 ? original.engine : null;
  const receipt = oldEngine?.receipts?.[requestId];
  if (receipt) {
    if (receipt.fingerprint !== fingerprint) fail('already-exists', '同一操作編號不能更改內容。');
    return { record: original, result: receipt.result, duplicate: true, receiptRevision: receipt.revision };
  }
  if (!oldEngine && action !== 'open') fail('failed-precondition', '請重新登入以升級安全存檔。');
  if (action !== 'open' && command.revision !== original.revision) fail('revision-conflict', '其他分頁已更新存檔，原操作版本已過期；請確認最新餘額後重新操作。');
  if (oldEngine && now - oldEngine.lastActionAt < 100) fail('resource-exhausted', '操作太快，請稍後再試。');
  if (!['open', 'sound'].includes(action) && now < (oldEngine?.lockedUntil || 0)) fail('failed-precondition', '請等本次 Run 播放完畢。');
  const game = readAccount(original);
  if (!oldEngine && game.pending) fail('failed-precondition', '升級前的未結算局需要管理員確認，存檔已保留。');
  const before = { credits: game.credits, bonus: game.bonus, reservedBet: game.reservedBet };
  const submittedBets = [...(args.bets || game.bets)];
  let result = {}, lockedUntil = oldEngine?.lockedUntil || 0;
  let checkIn = original.dailyCheckIn;
  const rng = max => {
    // Only trusted server code supplies a function. Defer entropy until the
    // game actually needs it; replay/open/collect never read DRAW_SECRET.
    const value=typeof draw==='function'?draw(max):draw;
    if (!Number.isInteger(value) || value < 0 || value >= max) fail('internal', '伺服器抽選未準備完成。');
    return value;
  };
  const finishPlay = () => {
    const pending = game.pending, index = pending.index;
    if (BOARD[index].id === 'again') result = { kind: 'again', index, win: 0 };
    else { const { state, ...details } = settleSpin(game, pending.id, pending.step, rng); result = { ...details, index }; }
    lockedUntil = now + RUN_MS;
  };
  try {
    switch (action) {
      case 'open': break;
      case 'checkIn': {
        if (game.pending || game.bonus || game.reservedBet || game.bets.some(Boolean)) fail('failed-precondition', '請先完成本局或清除押注，再領取打卡點數。');
        const day = taipeiDay(now);
        if (checkIn && !dailyReceipt(checkIn)) fail('failed-precondition', '打卡紀錄異常，請聯絡管理員；不會重複發點。');
        if (checkIn?.day >= day) fail('already-exists', '今天已領取打卡點數，明天再來！');
        const beforeCredits = game.credits;
        game.credits += DAILY_POINTS;
        if (!Number.isSafeInteger(game.credits)) fail('out-of-range', '分數超過精確計算範圍。');
        checkIn = { id: `daily-${day}`, day, amount: DAILY_POINTS, beforeCredits, afterCredits: game.credits,
          at: now, revision: original.revision + 1 };
        result = { kind: 'checkIn', ...checkIn };
        break;
      }
      case 'bet': placeBet(game, args.index); break;
      case 'clear': clearBets(game); break;
      case 'repeat': repeatBets(game); break;
      case 'playSelection':
        if (typeof roundId !== 'string' || roundId.length < 16) fail('internal', '缺少伺服器局號。');
        selectBets(game, args.bets); startSpin(game, rng, roundId);
        game.pending.fastFlow = true; finishPlay(); break;
      case 'continuePlay': {
        const pending = game.pending;
        if (!pending?.fastFlow || pending.id !== args.id || pending.step !== args.step || BOARD[pending.index].id !== 'again') fail('failed-precondition', '免費再轉局號不符或已完成。');
        game.pending = { ...pending, index: rng(24), step: pending.step + 1 };
        finishPlay(); break;
      }
      case 'spinSelection':
        selectBets(game, args.bets);
        // Selection and draw commit together; the client never supplies money or outcomes.
      case 'spin':
        if (typeof roundId !== 'string' || roundId.length < 16) fail('internal', '缺少伺服器局號。');
        startSpin(game, rng, roundId); lockedUntil = now + RUN_MS; break;
      case 'settle': {
        const settled = settleSpin(game, args.id, args.step, rng);
        if (settled.kind === 'stale') fail('failed-precondition', '本局已結算或局號不符。');
        const { state, ...details } = settled; result = details;
        if (settled.kind === 'again') lockedUntil = now + RUN_MS;
        break;
      }
      case 'guess': { const { state, ...details } = guess(game, args.choice, rng); result = details; lockedUntil = now + RUN_MS; break; }
      case 'collect': {
        const previousCredits = game.credits;
        const { amount } = collect(game); result = { amount, previousCredits }; break;
      }
      case 'sound': game.sound = args.enabled; break;
    }
  } catch (error) { if (error instanceof GameError) throw error; fail('failed-precondition', error.message); }
  let refill = false;
  if (isDeveloper(user) && game.credits === 0 && game.bonus === 0 && game.reservedBet === 0 && !game.pending && !game.bets.some(Boolean)) {
    game.credits = 500; refill = true;
  }
  if (!restoreState(game) || !Number.isSafeInteger(game.credits + game.bonus)) fail('out-of-range', '分數超過精確計算範圍。');
  const revision = current === null ? 0 : original.revision + 1;
  const receipts = Object.fromEntries(Object.entries(oldEngine?.receipts || {}).sort((a, b) => a[1].revision - b[1].revision).slice(-31));
  receipts[requestId] = { fingerprint, result, revision, giftRevision: oldEngine?.giftRevision || 0 };
  const event = { requestId, action, at: now, revision, before, bets: submittedBets,
    after: { credits: game.credits, bonus: game.bonus, reservedBet: game.reservedBet }, result, refill };
  const engine = { version: 2, giftRevision: oldEngine?.giftRevision || 0, lockedUntil, lastActionAt: now, receipts, lastEvent: event,
    baseline: oldEngine?.baseline || { at: now, credits: before.credits, bonus: before.bonus, legacy: current !== null } };
  return { record: { ...original, revision, game, engine, ...(checkIn ? { dailyCheckIn: checkIn } : {}) }, result, duplicate: false, receiptRevision: revision };
}

