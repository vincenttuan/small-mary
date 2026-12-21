import { installVersionChecks } from './app-update.js?v=2a3b45974080f586';

const updates = installVersionChecks();
if (!await updates.check({ startup: true })) {
  try {
    await Promise.all([import('./player.js?v=2a3b45974080f586'), import('./share.js?v=2a3b45974080f586')]);
  } catch {
    const notice = document.getElementById('update-notice');
    notice.hidden = false;
    notice.textContent = '遊戲載入未完成，請確認網路後重新整理。';
  }
}
