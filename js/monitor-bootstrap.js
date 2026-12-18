import { installVersionChecks } from './app-update.js?v=d19b8d374177cbef';
const updates = installVersionChecks();
if (!await updates.check({startup:true})) import('./monitor.js?v=d19b8d374177cbef').catch(() => {
  document.getElementById('message').textContent = '監控中心載入失敗，請確認網路後重新整理。';
});
