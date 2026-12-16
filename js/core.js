export const SYMBOLS = Object.freeze([
  { id: 'bar', name: 'BAR', file: 'Bar', multiplier: 100, smallMultiplier: 50 },
  { id: 'seven', name: '77', file: 'LuckySeven', multiplier: 40, smallMultiplier: 20 },
  { id: 'star', name: '星星', file: 'Star', multiplier: 30, smallMultiplier: 15 },
  { id: 'watermelon', name: '西瓜', file: 'Watermelon', multiplier: 20, smallMultiplier: 10 },
  { id: 'bell', name: '鈴鐺', file: 'Bell', multiplier: 20, smallMultiplier: 10 },
  { id: 'mango', name: '芒果', file: 'Mango', multiplier: 15, smallMultiplier: 10 },
  { id: 'orange', name: '橘子', file: 'Orange', multiplier: 10, smallMultiplier: 5 },
  { id: 'apple', name: '蘋果', file: 'Apple', multiplier: 5, smallMultiplier: 5 },
]);
// Clockwise from the upper-left corner, following the supplied reference board.
const slot = (id, small = false) => ({ id, small });
export const BOARD = Object.freeze([
  slot('bell'), slot('bell', true), slot('apple', true), slot('bar'),
  slot('bar', true), slot('mango'), slot('watermelon', true),
  slot('watermelon'), slot('apple', true), slot('again'), slot('apple'), slot('bell'),
  slot('orange'), slot('orange', true), slot('apple', true), slot('seven'),
  slot('seven', true), slot('mango'), slot('mango', true),
  slot('star'), slot('star', true), slot('again'), slot('apple'), slot('orange'),
]);
export function slotMultiplier(cell) {
  if (cell.id === 'again') return 0;
  const symbol = SYMBOLS.find(s => s.id === cell.id);
  return cell.small ? symbol.smallMultiplier : symbol.multiplier;
}
export const STORAGE_KEY = 'small-mary:v1';
const blankBets = () => Array(8).fill(0);
const integer = (n, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(n) && n >= 0 && n <= max;
export const totalBet = state => state.bets.reduce((sum, n) => sum + n, 0);
export const BET_COST = 5;
export const totalStake = state => totalBet(state) * BET_COST;
export const unpaidBet = state => totalStake(state) - (state.reservedBet ?? 0);
export const guessMultiplier = state => state.bonus ? Math.min(state.guesses + 1, 9) : 1;
export function initialState() {
  return { version: 2, credits: 500, reservedBet: 0, bets: blankBets(), previousBets: blankBets(),
    bonus: 0, guessBase: 0, guesses: 0, lastGuess: null, round: 0, pending: null, history: [], sound: true, rescueAt: null };
}
export function restoreState(raw) {
  try {
    const s = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const validBets = v => Array.isArray(v) && v.length === 8 && v.every(n => integer(n, 99));
    if (!s || ![1, 2].includes(s.version) || !integer(s.credits) || !integer(s.bonus) ||
      !integer(s.round) || !integer(s.guesses) || !validBets(s.bets) || !validBets(s.previousBets)) return null;
    if (s.guessBase !== undefined && (!integer(s.guessBase) || (s.bonus > 0 && s.guessBase === 0))) return null;
    const reservedBet = s.reservedBet ?? 0;
    if (!integer(reservedBet, s.version === 1 ? totalBet(s) : totalStake(s)) || !integer(s.credits + reservedBet) ||
      ((s.pending || s.bonus) && reservedBet !== 0)) return null;
    if (s.pending && (!integer(s.pending.index, 23) || !integer(s.pending.step) ||
      !validBets(s.pending.bets) || s.pending.bets.every(n => n === 0) ||
      (s.pending.stakeCost !== undefined && !integer(s.pending.stakeCost)) ||
      typeof s.pending.id !== 'string' || s.pending.id.length > 100 || s.bonus !== 0)) return null;
    if (s.rescueAt !== null && (!integer(s.rescueAt) || s.credits > 0 || reservedBet || s.bonus || s.pending)) return null;
    if (!Array.isArray(s.history)) return null;
    const history = s.history.slice(0, 12).filter(h => h && integer(h.round) &&
      typeof h.label === 'string' && h.label.length < 60 && integer(h.win) && integer(h.bet));
    // Refund an unstarted old amount-based selection; an already-started round
    // keeps its saved result and payout. New selections are always counts.
    const resetLegacyBets = s.version === 1 && !s.pending && !s.bonus;
    return { version: 2, credits: s.credits + (resetLegacyBets ? reservedBet : 0),
      reservedBet: resetLegacyBets ? 0 : reservedBet, bets: resetLegacyBets ? blankBets() : [...s.bets],
      previousBets: s.version === 1 ? s.previousBets.map(n => Math.ceil(n / BET_COST)) : [...s.previousBets],
      bonus: s.bonus, guessBase: s.guessBase ?? s.bonus,
      guesses: s.guessBase === undefined && s.bonus ? 0 : s.guesses, round: s.round,
      lastGuess: s.lastGuess && integer(s.lastGuess.number, 9) && ['big', 'small'].includes(s.lastGuess.choice) && typeof s.lastGuess.won === 'boolean'
        ? { number: s.lastGuess.number, choice: s.lastGuess.choice, won: s.lastGuess.won } : null,
      pending: s.pending ? { ...s.pending, bets: [...s.pending.bets],
        stakeCost: s.pending.stakeCost ?? s.pending.bets.reduce((a, b) => a + b, 0) * (s.version === 1 ? 1 : BET_COST) } : null,
      history, sound: s.sound !== false, rescueAt: null };
  } catch { return null; }
}
// Rejection sampling avoids modulo bias. No server or paid currency is involved.
export function randomInt(max) {
  if (!Number.isInteger(max) || max < 1 || max > 0x100000000) throw new Error('抽選範圍錯誤');
  const limit = Math.floor(0x100000000 / max) * max;
  const value = new Uint32Array(1);
  do { globalThis.crypto.getRandomValues(value); } while (value[0] >= limit);
  return value[0] % max;
}
function idle(s) {
  if (s.pending || s.bonus) throw new Error('請先完成本局或收分');
}
export function setBet(s, index, delta) {
  idle(s);
  if (!integer(index, 7) || !Number.isInteger(delta)) throw new Error('押分設定錯誤');
  const next = s.bets[index] + delta;
  if (next < 0 || next > 99) throw new Error('每種圖案可押 0～99 次');
  if (delta > 0 && delta * BET_COST > s.credits) throw new Error('積分不足，無法押注');
  const paid = s.reservedBet ?? 0;
  const payment = delta > 0 ? delta * BET_COST : -Math.min(-delta * BET_COST, paid);
  s.credits -= payment; s.reservedBet = paid + payment;
  s.bets[index] = next;
  return s;
}
export function placeBet(s, index) { return setBet(s, index, 1); }
export function selectBets(s, counts) {
  idle(s);
  if (!Array.isArray(counts) || counts.length !== 8 || !counts.every(n => integer(n, 99))) throw new Error('押分設定錯誤');
  const cost = counts.reduce((sum, n) => sum + n, 0) * BET_COST;
  const available = s.credits + (s.reservedBet ?? 0);
  if (cost > available) throw new Error('積分不足，無法押注');
  s.credits = available - cost; s.reservedBet = cost; s.bets = [...counts];
  return s;
}
export function clearBets(s) {
  idle(s); s.credits += s.reservedBet ?? 0; s.reservedBet = 0; s.bets = blankBets(); return s;
}
export function repeatBets(s) {
  idle(s);
  const sum = s.previousBets.reduce((a, b) => a + b, 0) * BET_COST;
  if (!sum) throw new Error('先玩一局，就能重押上局');
  const available = s.credits + (s.reservedBet ?? 0);
  if (sum > available) throw new Error('積分不足，無法重押上局');
  s.credits = available - sum; s.reservedBet = sum;
  s.bets = [...s.previousBets]; return s;
}
export function startSpin(s, rng = randomInt, id = globalThis.crypto.randomUUID()) {
  idle(s);
  const cost = totalBet(s);
  if (!cost) throw new Error('先選一個喜歡的圖案押分');
  const remaining = unpaidBet(s);
  if (remaining > s.credits) throw new Error('積分不足，請清除後重新押分');
  s.credits -= remaining; s.reservedBet = 0; s.round++; s.guesses = 0; s.guessBase = 0; s.lastGuess = null; s.rescueAt = null;
  s.previousBets = [...s.bets];
  s.pending = { id, index: rng(24), bets: [...s.bets], stakeCost: totalStake(s), step: 0 };
  return s;
}
export function settleSpin(s, expectedId, expectedStep, rng = randomInt) {
  const p = s.pending;
  if (!p || p.id !== expectedId || p.step !== expectedStep) return { state: s, kind: 'stale' };
  const cell = BOARD[p.index];
  if (cell.id === 'again') {
    s.pending = { ...p, index: rng(24), step: p.step + 1 };
    return { state: s, kind: 'again', win: 0 };
  }
  const symbolIndex = SYMBOLS.findIndex(x => x.id === cell.id);
  const symbol = SYMBOLS[symbolIndex];
  const multiplier = slotMultiplier(cell);
  const win = p.bets[symbolIndex] * multiplier;
  const label = `${cell.small ? '小' : ''}${symbol.name} ×${multiplier}`;
  s.bonus = win; s.guessBase = win; s.pending = null;
  if (!win) s.bets = blankBets();
  s.history.unshift({ round: s.round, label, win, bet: p.stakeCost ?? p.bets.reduce((a, b) => a + b, 0) * BET_COST });
  s.history = s.history.slice(0, 12);
  return { state: s, kind: win ? 'win' : 'miss', win, label };
}
export function collect(s) {
  if (s.pending || !s.bonus) throw new Error('目前沒有待領獎分');
  const amount = s.bonus;
  s.credits += amount; s.bonus = 0; s.guessBase = 0; s.guesses = 0; s.lastGuess = null;
  s.bets = blankBets();
  return { state: s, amount };
}
export function guess(s, choice, rng = randomInt) {
  if (s.pending || !s.bonus) throw new Error('目前無法猜大小');
  if (!['big', 'small'].includes(choice)) throw new Error('請選擇大或小');
  const multiplier = Math.min(s.guesses + 2, 9);
  const nextBonus = s.bonus * multiplier;
  if (!integer(nextBonus) || !integer(s.credits + nextBonus)) throw new Error('獎分已達精確計分上限，請先按 Score 收分');
  const previousBonus = s.bonus;
  const number = rng(10);
  const won = (number >= 5 ? 'big' : 'small') === choice;
  s.guesses++; s.bonus = won ? nextBonus : 0;
  s.guessBase = won ? s.guessBase || previousBonus : 0;
  if (!won) s.bets = blankBets();
  s.lastGuess = { number, choice, won };
  return { state: s, number, won, multiplier: guessMultiplier(s), previousBonus };
}
export function updateRescue(s) {
  // Legacy callers may clear a deadline, but can never grant more credits.
  s.rescueAt = null;
  return false;
}
