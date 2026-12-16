import { installVersionChecks } from './app-update.js?v=7cc26739e41cc3df';
const updates = installVersionChecks();
if (!await updates.check({startup:true})) import('./monitor.js?v=7cc26739e41cc3df').catch(() => {
  document.getElementById('message').textContent = '監控中心載入失敗，請確認網路後重新整理。';
});
