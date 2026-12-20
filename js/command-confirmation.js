import { readAccount } from './account-state.js?v=1498750d7544b30a';

// Observe only the signed-in user's Firebase snapshot. Database rules prohibit
// ALL client writes; these receipts are created by the authoritative backend.
// An animation, local preview or unmatched balance update is never a receipt.
export function createCommandConfirmation() {
  let latest = null;
  const waiting = new Set();
  function receiptFor(command) {
    const record = latest;
    const receipt = record?.engine?.receipts?.[command.requestId];
    if (!receipt || receipt.fingerprint !== JSON.stringify([command.action, command.args, command.revision ?? null]) ||
        !Number.isSafeInteger(receipt.revision) || receipt.revision !== command.revision + 1 ||
        receipt.revision > record.revision) return null;
    return { state: readAccount(record), revision: record.revision,
      result: receipt.result ?? {}, receiptRevision: receipt.revision,
      onlyIncomingGifts: record.revision > receipt.revision && record.revision - receipt.revision === (record.engine.giftRevision || 0) - (receipt.giftRevision || 0) };
  }
  return {
    reset() {
      latest = null;
      for (const item of waiting) item.reject(new Error('帳號狀態已變更，請重新操作。'));
      waiting.clear();
    },
    observe(record) {
      if (record?.engine?.version !== 2 || record.revision < (latest?.revision ?? -1)) return;
      readAccount(record);
      latest = record;
      for (const item of waiting) {
        const reply = receiptFor(item.command);
        if (reply) item.resolve(reply);
      }
    },
    async confirm(command, send) {
      const known = receiptFor(command);
      if (known) return known;
      let item;
      const committed = new Promise((resolve, reject) => { item = { command, resolve, reject }; });
      waiting.add(item);
      try {
        // Keep one HTTP request with the original ID; a late response/error is
        // consumed by the race and cannot overwrite a newer confirmed action.
        const http = Promise.resolve().then(send);
        const reply = receiptFor(command);
        if (reply) item.resolve(reply);
        return await Promise.race([http, committed]);
      } finally { waiting.delete(item); }
    },
  };
}
