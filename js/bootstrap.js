import { installVersionChecks } from './app-update.js?v=16ffa8c03d5dcbdd';

const updates = installVersionChecks();
if (!await updates.check({ startup: true })) {
  try {
    await Promise.all([import('./player.js?v=16ffa8c03d5dcbdd'), import('./share.js?v=16ffa8c03d5dcbdd')]);
  } catch {
    const notice = document.getElementById('update-notice');
    notice.hidden = false;
    notice.textContent = '遊戲載入未完成，請確認網路後重新整理。';
  }
}
