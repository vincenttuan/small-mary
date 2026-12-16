import { installVersionChecks } from './app-update.js?v=c72bc2752e0cd61c';
const updates = installVersionChecks();
if (!await updates.check({startup:true})) import('./monitor.js?v=c72bc2752e0cd61c').catch(() => {
  document.getElementById('message').textContent = '監控中心載入失敗，請確認網路後重新整理。';
});
