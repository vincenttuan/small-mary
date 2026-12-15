// Generate a standalone visual fixture from the production dialog. No auth or DB.
import { readFile, writeFile } from 'node:fs/promises';
const html = await readFile(new URL('../player.html', import.meta.url), 'utf8');
const dialog = html.match(/<dialog id="reward-dialog"[\s\S]*?<\/dialog>/)[0];
await writeFile(new URL('../tests/reward-preview.html', import.meta.url), `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>打卡加分介面預覽</title><link rel="stylesheet" href="../css/player.css?v=daily1"></head><body><main class="app-shell"><h1>打卡加分介面預覽</h1><p>此頁只有合成測試資料，沒有登入、發點或存檔。</p><button id="preview-daily" type="button">預覽打卡加分</button><p id="preview-status" role="status"></p><img src="../assets/images/Background05.jpg" alt="機台背景"></main>${dialog}<script type="module">
import { createRewardNotice } from '../js/reward-notice.js?v=daily1';
import { taipeiDay } from '../js/daily-check-in.js?v=daily1';
let sequence = 0;
const notice = createRewardNotice({ document, reducedMotion: () => matchMedia('(prefers-reduced-motion: reduce)').matches,
  onClosed: () => { document.getElementById('preview-status').textContent = '加分通知已關閉，未執行任何真正發點。'; } });
function show() {
  notice.session('synthetic-preview-' + (++sequence));
  const at = Date.now(), day = taipeiDay(at);
  notice.daily({ id: 'daily-' + day, day, amount: 150, beforeCredits: 500, afterCredits: 650, at, revision: 1 });
  notice.flush({ ready: true, currentCredits: 650 });
}
document.getElementById('preview-daily').addEventListener('click', show);
show();
</script></body></html>`);
