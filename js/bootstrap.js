import { installVersionChecks } from './app-update.js?v=56af16b7a9c0e8e3';

const updates = installVersionChecks();
if (!await updates.check({ startup: true })) {
  try {
    await Promise.all([import('./player.js?v=56af16b7a9c0e8e3'), import('./share.js?v=56af16b7a9c0e8e3')]);
  } catch {
    const notice = document.getElementById('update-notice');
    notice.hidden = false;
    notice.textContent = '遊戲載入未完成，請確認網路後重新整理。';
  }
}
