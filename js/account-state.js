import { initialState, restoreState } from './core.js?v=2dd6adc6d7297fbd';

export function openAccount(current, now = Date.now()) {
  // Only a genuinely missing cloud record receives the welcome balance.
  // Invalid existing data must never silently reset or regrant credits.
  if (current === null) return {
    version: 1, createdAt: now, initialCredits: 500, revision: 0,
    game: initialState(),
  };
  readAccount(current);
  return current;
}
export function readAccount(record) {
  if (!record || record.version !== 1 || record.initialCredits !== 500 ||
      !Number.isSafeInteger(record.revision) || record.revision < 0 ||
      !Number.isSafeInteger(record.createdAt) || record.createdAt < 0) {
    throw new Error('帳號存檔無法讀取，請聯絡管理員；不會重設餘額。');
  }
  const game = record.game;
  if (!game || typeof game !== 'object') throw new Error('遊戲存檔格式不正確。');
  // RTDB omits null fields and empty lists when storing JSON.
  const state = restoreState({ ...game, history: game.history ?? [],
    pending: game.pending ?? null, lastGuess: game.lastGuess ?? null, rescueAt: null });
  if (!state) throw new Error('遊戲存檔無法讀取，請聯絡管理員；不會重設餘額。');
  return state;
}
export function changeAccount(record, operation) {
  const state = readAccount(record);
  const result = operation(state);
  if (!restoreState(state)) throw new Error('遊戲狀態無法儲存。');
  return { record: { ...record, revision: record.revision + 1, game: state }, state, result };
}

export function isDeveloper(user) {
  return user?.email === 'vincenttuan@gmail.com' && user.emailVerified === true &&
    user.providerData?.some(provider => provider.providerId === 'google.com') === true;
}
export function refillDeveloperAccount(record, user) {
  if (!record || !isDeveloper(user)) return;
  const state = readAccount(record);
  if (state.credits !== 0 || state.reservedBet !== 0 || state.bonus !== 0 ||
      state.pending || state.bets.some(Boolean)) return;
  return changeAccount(record, game => { game.credits = 500; }).record;
}
