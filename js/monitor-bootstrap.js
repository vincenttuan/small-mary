import { installVersionChecks } from './app-update.js?v=06221f09c137242c';
const updates = installVersionChecks();
if (!await updates.check({startup:true})) import('./monitor.js?v=06221f09c137242c').catch(() => {
  document.getElementById('message').textContent = '監控中心載入失敗，請確認網路後重新整理。';
});
