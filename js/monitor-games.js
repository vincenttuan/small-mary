import { monitorRows, rankMonitorPlayers, betLabel, resultLabel } from './monitor-model.js?v=d19b8d374177cbef';

export const pokerRiskLabels = {
  'legacy-unverified': '舊版餘額來源未驗證，需人工查證',
  'audit-gap': '稽核紀錄有缺口，需查證',
  'projection-lag': '監控摘要落後於牌局，等待補送',
  'legacy_baseline': '以啟用監控時餘額為基準，先前歷史未回填',
  'large_credit_change': '單次分數變化較大，需核對紀錄',
  'balance_mismatch': '目前分數與已記錄帳目不一致，需查證',
  'unexplained-balance': '目前分數與已記錄帳目不一致，需查證',
  'counter-overflow': '累計帳目超過安全整數範圍，已停止顯示該項計數',
};
const phases = { ready: '等待開局', holding: '選擇保牌', win: '等待比大小／收分', guess: '比大小中',
  BET_INIT: '等待開局', STAGE_1: '第 3 張決策', STAGE_2: '第 5 張決策', STAGE_3: '第 6 張決策',
  SHOWDOWN: '本局已結算', DOUBLE: '比大小中' };

export function gameMonitorRows(gameId, players, presence, alerts, now, ranks = rankMonitorPlayers(players)) {
  if (gameId === 'small-mary') return monitorRows(players, presence, alerts, now, ranks);
  return Object.entries(players).map(([uid, p]) => {
    const sessions = Object.values(presence[uid] || {});
    const online = gameId === 'golden-poker-5pk' ? sessions.some(s => s.online === true)
      : sessions.some(s => ['visible', 'hidden'].includes(s.visibility));
    const result = p.latestResult || null;
    return { ...p, uid, rank: ranks.get(uid), bonus: p.win || 0, online,
      running: ['holding','guess','DOUBLE'].includes(p.phase) || /^STAGE_/.test(p.phase),
      status: p.phase==='SHOWDOWN'&&p.win>0?'等待比大小／收分':phases[p.phase] || p.phase || '待機', lastActivity: p.updatedAt || 0,
      risks: (p.riskFlags || []).map(code => pokerRiskLabels[code] || code),
      moderation: { suspended: false }, events: [],
      lastRound: result ? { action: 'poker-result', at: result.at, result } : null };
  }).sort((a, b) => Number(b.online) - Number(a.online) || b.lastActivity - a.lastActivity || a.uid.localeCompare(b.uid));
}

export function gameBetLabel(gameId, value, totalBet) {
  if (gameId === 'small-mary') return betLabel(value);
  return `底注 ${Number(value || 0).toLocaleString('zh-TW')} 分${Number.isFinite(totalBet) ? ` · 本局累計 ${totalBet.toLocaleString('zh-TW')} 分` : ''}`;
}

export function gameResultLabel(gameId, event) {
  if (gameId === 'small-mary') return resultLabel(event);
  if (!event) return '尚無已結算結果';
  if (event.action === 'guess') return `比大小 · 待收分 ${event.before?.bonus || 0} → ${event.after?.bonus || 0}`;
  const result = event.result || {};
  return result.name || event.resultName || event.resultId || '已記錄操作';
}

export function pokerHistory(value) {
  return Object.values(value?.events || {}).filter(e => Number.isSafeInteger(e.revision))
    .sort((a, b) => b.revision - a.revision)
    .map(e => ({ ...e, before: { credits: e.beforeCredits, bonus: e.beforeWin },
      after: { credits: e.afterCredits, bonus: e.afterWin }, result: { name: e.resultName || e.resultId } }));
}
