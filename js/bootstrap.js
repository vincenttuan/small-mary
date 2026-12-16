import { installVersionChecks } from './app-update.js?v=190fd742022dc128';

const updates = installVersionChecks();
if (!await updates.check({ startup: true })) {
  try {
    await Promise.all([import('./player.js?v=190fd742022dc128'), import('./share.js?v=190fd742022dc128')]);
  } catch {
    const notice = document.getElementById('update-notice');
    notice.hidden = false;
    notice.textContent = '遊戲載入未完成，請確認網路後重新整理。';
  }
}
