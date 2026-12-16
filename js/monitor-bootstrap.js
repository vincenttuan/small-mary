import { installVersionChecks } from './app-update.js?v=bd59361a96715332';
const updates = installVersionChecks();
if (!await updates.check({startup:true})) import('./monitor.js?v=bd59361a96715332').catch(() => {
  document.getElementById('message').textContent = '監控中心載入失敗，請確認網路後重新整理。';
});
