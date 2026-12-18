import { installVersionChecks } from './app-update.js?v=715a227c991c9bec';
const updates = installVersionChecks();
if (!await updates.check({startup:true})) import('./monitor.js?v=715a227c991c9bec').catch(() => {
  document.getElementById('message').textContent = '監控中心載入失敗，請確認網路後重新整理。';
});
