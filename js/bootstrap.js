import { installVersionChecks } from './app-update.js?v=0e9d64dd2bf9d8d8';

const updates = installVersionChecks();
if (!await updates.check({ startup: true })) {
  try {
    await Promise.all([import('./player.js?v=0e9d64dd2bf9d8d8'), import('./share.js?v=0e9d64dd2bf9d8d8')]);
  } catch {
    const notice = document.getElementById('update-notice');
    notice.hidden = false;
    notice.textContent = '遊戲載入未完成，請確認網路後重新整理。';
  }
}
