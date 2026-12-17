import { installVersionChecks } from './app-update.js?v=2dd6adc6d7297fbd';
const updates = installVersionChecks();
if (!await updates.check({startup:true})) import('./monitor.js?v=2dd6adc6d7297fbd').catch(() => {
  document.getElementById('message').textContent = '監控中心載入失敗，請確認網路後重新整理。';
});
