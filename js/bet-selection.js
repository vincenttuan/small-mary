import { selectBets } from './core.js?v=0caebdd6066d0c2d';

export function previewSelection(state, bets) {
  return bets === null ? state : selectBets({ ...state }, bets);
}
export function sameBetBalance(before, after) {
  return before.credits === after.credits && before.reservedBet === after.reservedBet &&
    before.round === after.round && before.bonus === after.bonus && !before.pending && !after.pending &&
    before.bets.every((count, i) => count === after.bets[i]);
}
