import { readAccount, isDeveloper } from './account-state.js?v=06221f09c137242c';

// Firebase rules authenticate this read. Apps Script is needed only when
// opening the account must actually change trusted state.
export function needsAccountOpen(record, user) {
  if (record === null) return true;
  const state = readAccount(record);
  if (record.engine?.version !== 2) return true;
  return isDeveloper(user) && state.credits === 0 && state.bonus === 0 &&
    state.reservedBet === 0 && !state.pending && !state.bets.some(Boolean);
}
