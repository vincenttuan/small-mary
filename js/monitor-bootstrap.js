import { installVersionChecks } from './app-update.js?v=8f85cc9a0229a558';
const updates = installVersionChecks();
if (!await updates.check({startup:true})) import('./monitor.js?v=8f85cc9a0229a558').catch(() => {
  document.getElementById('message').textContent = '監控中心載入失敗，請確認網路後重新整理。';
});
