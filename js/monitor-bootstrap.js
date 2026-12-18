import { installVersionChecks } from './app-update.js?v=27b393ee990d2438';
const updates = installVersionChecks();
if (!await updates.check({startup:true})) import('./monitor.js?v=27b393ee990d2438').catch(() => {
  document.getElementById('message').textContent = '監控中心載入失敗，請確認網路後重新整理。';
});
