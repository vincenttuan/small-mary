import { installVersionChecks } from './app-update.js?v=d19b8d374177cbef';

const updates = installVersionChecks();
if (!await updates.check({ startup: true })) {
  try {
    await Promise.all([import('./player.js?v=d19b8d374177cbef'), import('./share.js?v=d19b8d374177cbef')]);
  } catch {
    const notice = document.getElementById('update-notice');
    notice.hidden = false;
    notice.textContent = '遊戲載入未完成，請確認網路後重新整理。';
  }
}
