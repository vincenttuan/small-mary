import { installVersionChecks } from './app-update.js?v=236ef4e16e83b48a';

const updates = installVersionChecks();
if (!await updates.check({ startup: true })) {
  try {
    await Promise.all([import('./player.js?v=236ef4e16e83b48a'), import('./share.js?v=236ef4e16e83b48a')]);
  } catch {
    const notice = document.getElementById('update-notice');
    notice.hidden = false;
    notice.textContent = '遊戲載入未完成，請確認網路後重新整理。';
  }
}
