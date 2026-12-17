import { installVersionChecks } from './app-update.js?v=0e9d64dd2bf9d8d8';
const updates = installVersionChecks();
if (!await updates.check({startup:true})) import('./monitor.js?v=0e9d64dd2bf9d8d8').catch(() => {
  document.getElementById('message').textContent = '監控中心載入失敗，請確認網路後重新整理。';
});
