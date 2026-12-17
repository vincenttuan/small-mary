import { BOARD, SYMBOLS } from './core.js?v=c16b65e6de86f096';
export const actionNames = {open:'登入存檔',bet:'押注',clear:'清除押注',repeat:'重複押注',spin:'Spin',spinSelection:'Spin',playSelection:'Spin',continuePlay:'免費再轉',settle:'結算',guess:'比大小',collect:'收分',checkIn:'每日領取',sound:'音效設定','gift-send':'贈送分數','gift-receive':'收到分數',suspend:'暫停帳號',resume:'恢復帳號','admin-reopening-grant':'系統補分'};
export function betLabel(bets) { return (Array.isArray(bets) ? bets : []).map((n,i) => n ? `${SYMBOLS[i]?.name || '?'} ${n} 次` : '').filter(Boolean).join('、') || '無押注'; }
export function resultLabel(event) {
  if (!event) return '尚無本局紀錄';
  const r = event.result || {};
  if (event.action === 'guess') return `比大小：${r.won === true || r.win === true ? '猜中' : r.won === false || r.win === false ? '未中' : r.correct === true ? '猜中' : r.correct === false ? '未中' : '已結算'} · Bonus ${event.after?.bonus ?? 0}`;
  const cell = BOARD[r.index];
  const name = cell?.id === 'again' ? '再來一次' : cell ? (cell.small ? '小' : '大') + SYMBOLS.find(s=>s.id===cell.id)?.name : '';
  return `${name || actionNames[event.action] || event.action}${Number.isFinite(r.win) ? ' · 得分 ' + r.win : ''}`;
}
export function rankMonitorPlayers(players) {
  const sorted = Object.entries(players || {}).map(([uid,p]) => ({...p,uid})).sort((a,b) => b.credits-a.credits || a.uid.localeCompare(b.uid));
  let rank = 0; const ranks = new Map();
  sorted.forEach((p,i) => {
    if (!i || p.credits !== sorted[i-1].credits) rank = i+1;
    ranks.set(p.uid, rank);
  });
  return ranks;
}
export function monitorRows(players, presence, alerts, now, ranks = rankMonitorPlayers(players)) {
  const rows = Object.entries(players || {}).map(([uid, value]) => {
    const p = {...value, uid}, rank = ranks.get(uid);
    const sessions = Object.values(presence?.[p.uid] || {}), online = sessions.length > 0;
    const alert = alerts?.[p.uid], recentAlert = alert && now-alert.lastAt < 3600000 && alert.count >= 5 ? alert : null;
    const risks = [...(p.risk || [])];
    if (recentAlert) risks.push(`近一小時至少 ${recentAlert.count} 次請求被拒絕（${recentAlert.code}），需查證`);
    const running = p.lockedUntil > now;
    const status = p.moderation?.suspended ? '已暫停' : running ? (p.lastRound?.action === 'guess' ? '比大小中' : 'Run 中') : p.bonus ? '等待比大小／收分' : p.pending ? '等待續局' : '待機';
    const preview = sessions.reduce((latest, item) => !latest || item.at > latest.at ? item : latest, undefined);
    return {...p,rank,online,risks,running,status,preview};
  });
  return rows.sort((a,b) => Number(b.online)-Number(a.online) || b.lastActivity-a.lastActivity || a.uid.localeCompare(b.uid));
}
