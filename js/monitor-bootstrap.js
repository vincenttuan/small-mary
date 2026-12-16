import { installVersionChecks } from './app-update.js?v=190fd742022dc128';
const updates = installVersionChecks();
if (!await updates.check({startup:true})) import('./monitor.js?v=190fd742022dc128').catch(() => {
  document.getElementById('message').textContent = '監控中心載入失敗，請確認網路後重新整理。';
});
