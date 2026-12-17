import { installVersionChecks } from './app-update.js?v=aca7cc2ba81b6452';
const updates = installVersionChecks();
if (!await updates.check({startup:true})) import('./monitor.js?v=aca7cc2ba81b6452').catch(() => {
  document.getElementById('message').textContent = '監控中心載入失敗，請確認網路後重新整理。';
});
