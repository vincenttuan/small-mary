import { installVersionChecks } from './app-update.js?v=67a8ce1752a598ae';
const updates = installVersionChecks();
if (!await updates.check({startup:true})) import('./monitor.js?v=67a8ce1752a598ae').catch(() => {
  document.getElementById('message').textContent = '監控中心載入失敗，請確認網路後重新整理。';
});
