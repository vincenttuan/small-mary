// Generate a standalone visual fixture from the production dialog. No auth or DB.
import { readFile, writeFile } from 'node:fs/promises';
const html = await readFile(new URL('../player.html', import.meta.url), 'utf8');
const dialog = html.match(/<dialog id="reward-dialog"[\s\S]*?<\/dialog>/)[0];
await writeFile(new URL('../tests/reward-preview.html', import.meta.url), `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>補發通知介面預覽</title><link rel="stylesheet" href="../css/player.css?v=reward1"></head><body><main class="app-shell"><h1>補發通知介面預覽</h1><p>此頁只有合成測試資料，沒有登入、發點或存檔。</p><img src="../assets/images/Background05.jpg" alt="機台背景"></main>${dialog}<script type="module">
import { createRewardNotice } from '../js/reward-notice.js?v=reward1';
const notice = createRewardNotice({ document, reducedMotion: () => matchMedia('(prefers-reduced-motion: reduce)').matches });
notice.session('synthetic-preview');
notice.update({ 'reopening-20261216': { id: 'reopening-20261216', amount: 200, beforeCredits: 300, afterCredits: 500, at: 1000, revision: 1 } });
notice.flush({ ready: true, currentCredits: 500 });
</script></body></html>`);
