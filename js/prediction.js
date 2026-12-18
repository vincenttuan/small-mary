import { SYMBOLS, BOARD } from './core.js?v=27b393ee990d2438';

// Descriptive frequency only: no access to pending draws, balances or commands.
export function predictHistory(history) {
  const rows = SYMBOLS.map(s => ({ id: s.id, name: s.name, count: 0, small: 0, large: 0 }));
  const seen = new Set(); let total = 0;
  for (const item of (Array.isArray(history) ? history : []).slice(0, 12)) {
    if (!Number.isSafeInteger(item?.round) || item.round < 1 || seen.has(item.round) || typeof item.label !== 'string') continue;
    const match = /^(小)?(.+?)\s*×\s*\d+$/.exec(item.label.trim());
    const row = match && rows.find(row => row.name === match[2].trim());
    if (!row) continue;
    seen.add(item.round); total++; row.count++; row[match[1] ? 'small' : 'large']++;
  }
  const max = Math.max(...rows.map(row => row.count));
  return { total, rows, candidates: total >= 5 && max > 1 ? rows.filter(row => row.count === max) : [] };
}

export function bestSelection(history, available) {
  if (!Number.isSafeInteger(available) || available < 50) throw new Error('低於 50 分，無法最佳配置。');
  const stats = predictHistory(history);
  const slots = SYMBOLS.map(symbol => BOARD.filter(cell => cell.id === symbol.id).length);
  const weights = stats.total >= 5 ? stats.rows.map(row => row.count) : slots;
  const total = weights.reduce((sum, count) => sum + count, 0);
  const targets = weights.map(weight => weight / total * 10);
  const bets = Array(8).fill(0);
  // Largest remainder allocation, capped at nine, with deterministic ties.
  for (let n = 0; n < 10; n++) {
    let pick = -1;
    for (let i = 0; i < bets.length; i++) {
      if (bets[i] >= 9) continue;
      if (pick < 0 || targets[i] - bets[i] > targets[pick] - bets[pick] ||
        (targets[i] - bets[i] === targets[pick] - bets[pick] && slots[i] > slots[pick])) pick = i;
    }
    bets[pick]++;
  }
  return bets;
}

export function setupPrediction({ document, onOpen = () => {} }) {
  const $ = id => document.getElementById(id), dialog = $('prediction-dialog');
  let history = [], ready = false;
  function draw() {
    const result = predictHistory(ready ? history : []);
    $('prediction-sample').textContent = ready ? `依據你的最近 ${result.total} 局有效紀錄（最多 12 局）` : '登入並讀取帳號紀錄後，即可查看參考預測。';
    $('prediction-result').textContent = !ready ? '等待帳號紀錄' : result.total < 5 ? '資料不足，尚不提供參考預測' : result.candidates.length ? result.candidates.map(row => row.name).join('、') : '目前沒有明顯的歷史熱門圖案';
    $('prediction-reason').textContent = result.candidates.length ? `歷史頻率法：${result.candidates.length > 1 ? '並列' : ''}出現最多，每項 ${result.candidates[0].count} 次。這是歷史熱度，並非下次中獎機率。` : '至少累積 5 局後，依出現最多的圖案列出參考；同次數會並列。';
    const body = $('prediction-body'); body.replaceChildren();
    for (const row of result.rows) {
      const tr = document.createElement('tr');
      for (const value of [row.name, `${row.count} 次`, `大 ${row.large}／小 ${row.small}`, result.total ? `${Math.round(row.count / result.total * 100)}%` : '—']) {
        const td = document.createElement('td'); td.textContent = value; tr.append(td);
      }
      body.append(tr);
    }
  }
  $('prediction-open').addEventListener('click', () => { draw(); dialog.showModal(); onOpen(); });
  $('prediction-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close();
  });
  return { update(next, available) {
    if (history === next && ready === available) return;
    history = next; ready = available;
    if (dialog.open) draw();
  } };
}
