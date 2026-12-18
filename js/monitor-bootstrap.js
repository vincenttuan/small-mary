import { installVersionChecks } from './app-update.js?v=16ffa8c03d5dcbdd';
const updates = installVersionChecks();
if (!await updates.check({startup:true})) import('./monitor.js?v=16ffa8c03d5dcbdd').catch(() => {
  document.getElementById('message').textContent = '監控中心載入失敗，請確認網路後重新整理。';
});
