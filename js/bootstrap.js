import { installVersionChecks } from './app-update.js?v=c16b65e6de86f096';

const updates = installVersionChecks();
if (!await updates.check({ startup: true })) {
  try {
    await Promise.all([import('./player.js?v=c16b65e6de86f096'), import('./share.js?v=c16b65e6de86f096')]);
  } catch {
    const notice = document.getElementById('update-notice');
    notice.hidden = false;
    notice.textContent = '遊戲載入未完成，請確認網路後重新整理。';
  }
}
