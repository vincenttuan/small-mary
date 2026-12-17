import { installVersionChecks } from './app-update.js?v=06221f09c137242c';

const updates = installVersionChecks();
if (!await updates.check({ startup: true })) {
  try {
    await Promise.all([import('./player.js?v=06221f09c137242c'), import('./share.js?v=06221f09c137242c')]);
  } catch {
    const notice = document.getElementById('update-notice');
    notice.hidden = false;
    notice.textContent = '遊戲載入未完成，請確認網路後重新整理。';
  }
}
