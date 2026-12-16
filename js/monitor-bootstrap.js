import { installVersionChecks } from './app-update.js?v=f2d3bb143e197dd9';
const updates = installVersionChecks();
if (!await updates.check({startup:true})) import('./monitor.js?v=f2d3bb143e197dd9').catch(() => {
  document.getElementById('message').textContent = '監控中心載入失敗，請確認網路後重新整理。';
});
