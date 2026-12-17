import { installVersionChecks } from './app-update.js?v=c16b65e6de86f096';
const updates = installVersionChecks();
if (!await updates.check({startup:true})) import('./monitor.js?v=c16b65e6de86f096').catch(() => {
  document.getElementById('message').textContent = '監控中心載入失敗，請確認網路後重新整理。';
});
