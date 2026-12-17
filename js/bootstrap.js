import { installVersionChecks } from './app-update.js?v=88d697685c9b503c';

const updates = installVersionChecks();
if (!await updates.check({ startup: true })) {
  try {
    await Promise.all([import('./player.js?v=88d697685c9b503c'), import('./share.js?v=88d697685c9b503c')]);
  } catch {
    const notice = document.getElementById('update-notice');
    notice.hidden = false;
    notice.textContent = '遊戲載入未完成，請確認網路後重新整理。';
  }
}
