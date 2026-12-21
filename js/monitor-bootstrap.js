import { installVersionChecks } from './app-update.js?v=2a3b45974080f586';
const updates = installVersionChecks();
if (!await updates.check({startup:true})) import('./monitor.js?v=2a3b45974080f586').catch(() => {
  document.getElementById('message').textContent = '監控中心載入失敗，請確認網路後重新整理。';
});
