import { installVersionChecks } from './app-update.js?v=2dd6adc6d7297fbd';

const updates = installVersionChecks();
if (!await updates.check({ startup: true })) {
  try {
    await Promise.all([import('./player.js?v=2dd6adc6d7297fbd'), import('./share.js?v=2dd6adc6d7297fbd')]);
  } catch {
    const notice = document.getElementById('update-notice');
    notice.hidden = false;
    notice.textContent = '遊戲載入未完成，請確認網路後重新整理。';
  }
}
