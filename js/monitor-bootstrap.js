import { installVersionChecks } from './app-update.js?v=0caebdd6066d0c2d';
const updates = installVersionChecks();
if (!await updates.check({startup:true})) import('./monitor.js?v=0caebdd6066d0c2d').catch(() => {
  document.getElementById('message').textContent = '監控中心載入失敗，請確認網路後重新整理。';
});
