import { installVersionChecks } from './app-update.js?v=236ef4e16e83b48a';
const updates = installVersionChecks();
if (!await updates.check({startup:true})) import('./monitor.js?v=236ef4e16e83b48a').catch(() => {
  document.getElementById('message').textContent = '監控中心載入失敗，請確認網路後重新整理。';
});
