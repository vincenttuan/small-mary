import { installVersionChecks } from './app-update.js?v=aca7cc2ba81b6452';

const updates = installVersionChecks();
if (!await updates.check({ startup: true })) {
  try {
    await Promise.all([import('./player.js?v=aca7cc2ba81b6452'), import('./share.js?v=aca7cc2ba81b6452')]);
  } catch {
    const notice = document.getElementById('update-notice');
    notice.hidden = false;
    notice.textContent = '遊戲載入未完成，請確認網路後重新整理。';
  }
}
