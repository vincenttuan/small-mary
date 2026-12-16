import { installVersionChecks } from './app-update.js?v=f2d3bb143e197dd9';

const updates = installVersionChecks();
if (!await updates.check({ startup: true })) {
  try {
    await Promise.all([import('./player.js?v=f2d3bb143e197dd9'), import('./share.js?v=f2d3bb143e197dd9')]);
  } catch {
    const notice = document.getElementById('update-notice');
    notice.hidden = false;
    notice.textContent = '遊戲載入未完成，請確認網路後重新整理。';
  }
}
