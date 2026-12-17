import { installVersionChecks } from './app-update.js?v=46e185d0387dde00';
const updates = installVersionChecks();
if (!await updates.check({startup:true})) import('./monitor.js?v=46e185d0387dde00').catch(() => {
  document.getElementById('message').textContent = '監控中心載入失敗，請確認網路後重新整理。';
});
