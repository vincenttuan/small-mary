import { installVersionChecks } from './app-update.js?v=88d697685c9b503c';
const updates = installVersionChecks();
if (!await updates.check({startup:true})) import('./monitor.js?v=88d697685c9b503c').catch(() => {
  document.getElementById('message').textContent = '監控中心載入失敗，請確認網路後重新整理。';
});
