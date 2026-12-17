import { installVersionChecks } from './app-update.js?v=38f902359a0b7c93';
const updates = installVersionChecks();
if (!await updates.check({startup:true})) import('./monitor.js?v=38f902359a0b7c93').catch(() => {
  document.getElementById('message').textContent = '監控中心載入失敗，請確認網路後重新整理。';
});
