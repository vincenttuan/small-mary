import { installVersionChecks } from './app-update.js?v=7cc26739e41cc3df';

const updates = installVersionChecks();
if (!await updates.check({ startup: true })) {
  try {
    await Promise.all([import('./player.js?v=7cc26739e41cc3df'), import('./share.js?v=7cc26739e41cc3df')]);
  } catch {
    const notice = document.getElementById('update-notice');
    notice.hidden = false;
    notice.textContent = '遊戲載入未完成，請確認網路後重新整理。';
  }
}
