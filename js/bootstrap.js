import { installVersionChecks } from './app-update.js?v=c5f8b4b2dce92013';

const updates = installVersionChecks();
if (!await updates.check({ startup: true })) {
  try {
    await Promise.all([import('./player.js?v=c5f8b4b2dce92013'), import('./share.js?v=c5f8b4b2dce92013')]);
  } catch {
    const notice = document.getElementById('update-notice');
    notice.hidden = false;
    notice.textContent = '遊戲載入未完成，請確認網路後重新整理。';
  }
}
