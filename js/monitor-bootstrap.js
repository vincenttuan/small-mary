import { installVersionChecks } from './app-update.js?v=56af16b7a9c0e8e3';
const updates = installVersionChecks();
if (!await updates.check({startup:true})) import('./monitor.js?v=56af16b7a9c0e8e3').catch(() => {
  document.getElementById('message').textContent = '監控中心載入失敗，請確認網路後重新整理。';
});
