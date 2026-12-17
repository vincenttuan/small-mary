import { installVersionChecks } from './app-update.js?v=0be6289e8b46834c';
const updates = installVersionChecks();
if (!await updates.check({startup:true})) import('./monitor.js?v=0be6289e8b46834c').catch(() => {
  document.getElementById('message').textContent = '監控中心載入失敗，請確認網路後重新整理。';
});
