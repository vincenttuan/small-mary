import { installVersionChecks } from './app-update.js?v=9d194e0e1e6ee350';

const updates = installVersionChecks();
if (!await updates.check({ startup: true })) {
  try {
    await Promise.all([import('./player.js?v=9d194e0e1e6ee350'), import('./share.js?v=9d194e0e1e6ee350')]);
  } catch {
    const notice = document.getElementById('update-notice');
    notice.hidden = false;
    notice.textContent = '遊戲載入未完成，請確認網路後重新整理。';
  }
}
