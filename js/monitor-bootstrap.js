import { installVersionChecks } from './app-update.js?v=9d194e0e1e6ee350';
const updates = installVersionChecks();
if (!await updates.check({startup:true})) import('./monitor.js?v=9d194e0e1e6ee350').catch(() => {
  document.getElementById('message').textContent = '監控中心載入失敗，請確認網路後重新整理。';
});
