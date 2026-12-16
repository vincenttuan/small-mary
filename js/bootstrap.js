import { installVersionChecks } from './app-update.js?v=bd59361a96715332';

const updates = installVersionChecks();
if (!await updates.check({ startup: true })) {
  try {
    await Promise.all([import('./player.js?v=bd59361a96715332'), import('./share.js?v=bd59361a96715332')]);
  } catch {
    const notice = document.getElementById('update-notice');
    notice.hidden = false;
    notice.textContent = '遊戲載入未完成，請確認網路後重新整理。';
  }
}
