import { installVersionChecks } from './app-update.js?v=148772ab0002cced';

const updates = installVersionChecks();
if (!await updates.check({ startup: true })) {
  try {
    await Promise.all([import('./player.js?v=148772ab0002cced'), import('./share.js?v=148772ab0002cced')]);
  } catch {
    const notice = document.getElementById('update-notice');
    notice.hidden = false;
    notice.textContent = '遊戲載入未完成，請確認網路後重新整理。';
  }
}
