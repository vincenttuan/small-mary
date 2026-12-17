import { installVersionChecks } from './app-update.js?v=8f85cc9a0229a558';

const updates = installVersionChecks();
if (!await updates.check({ startup: true })) {
  try {
    await Promise.all([import('./player.js?v=8f85cc9a0229a558'), import('./share.js?v=8f85cc9a0229a558')]);
  } catch {
    const notice = document.getElementById('update-notice');
    notice.hidden = false;
    notice.textContent = '遊戲載入未完成，請確認網路後重新整理。';
  }
}
