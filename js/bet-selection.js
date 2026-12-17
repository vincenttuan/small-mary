import { selectBets } from './core.js?v=67a8ce1752a598ae';

export function previewSelection(state, bets) {
  return bets === null ? state : selectBets({ ...state }, bets);
}
export function sameBetBalance(before, after) {
  return before.credits === after.credits && before.reservedBet === after.reservedBet &&
    before.round === after.round && before.bonus === after.bonus && !before.pending && !after.pending &&
    before.bets.every((count, i) => count === after.bets[i]);
}
