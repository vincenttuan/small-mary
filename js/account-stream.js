import { needsAccountOpen } from './account-loading.js?v=67a8ce1752a598ae';
import { readAccount } from './account-state.js?v=67a8ce1752a598ae';

// Install one live subscription immediately. A temporary disconnect does not
// strand initialization behind a failed get(), or require a Google sign-out.
export function createAccountStream({ subscribe, user, canOpen, open, publish,
  onError, onSlow = onError, slowMs = 12000 }) {
  let stopped = false, latest, revision = -1, opening = false, opened = false, failed = false;
  let timer = setTimeout(() => {
    if (!stopped && revision < 0) onSlow(new Error('雲端連線較慢，正在等待恢復；也可按重新載入帳號。'));
  }, slowMs);
  async function process() {
    if (stopped || latest === undefined) return;
    try {
      if (latest !== null && latest.revision < revision) return;
      const needsOpen = !opened && !latest?.moderation?.suspended && needsAccountOpen(latest, user);
      if (needsOpen) {
        if (!canOpen() || opening || failed) return;
        opening = true;
        try {
          const response = await open();
          if (stopped) return;
          opened = true;
          if (response.revision >= revision) {
            revision = response.revision;
            clearTimeout(timer);
            publish(null, response);
          }
        } catch (error) {
          // The authoritative stream may arrive before a failed HTTP redirect.
          if (!opened || revision < 0) throw error;
        } finally { opening = false; }
        return;
      }
      const state = readAccount(latest);
      opened = true; revision = latest.revision; clearTimeout(timer);
      publish(latest, { state, revision });
    } catch (error) { if (!stopped) { failed = true; onError(error); } }
  }
  const stop = subscribe(record => { latest = record; void process(); }, error => {
    if (!stopped) { failed = true; clearTimeout(timer); onError(error); }
  });
  return {
    resume() { void process(); },
    retry() { failed = false; void process(); },
    close() { stopped = true; clearTimeout(timer); stop(); },
  };
}
