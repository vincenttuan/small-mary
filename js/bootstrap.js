import { installVersionChecks } from './app-update.js?v=1498750d7544b30a';

const updates = installVersionChecks();
if (!await updates.check({ startup: true })) {
  try {
    await Promise.all([import('./player.js?v=1498750d7544b30a'), import('./share.js?v=1498750d7544b30a')]);
  } catch {
    const notice = document.getElementById('update-notice');
    notice.hidden = false;
    notice.textContent = '遊戲載入未完成，請確認網路後重新整理。';
  }
}
