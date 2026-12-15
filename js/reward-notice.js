const CAMPAIGN = 'reopening-20261216';

export function reopeningNotice(rewards) {
  const r = rewards?.[CAMPAIGN];
  if (!r || r.id !== CAMPAIGN || r.amount !== 200 ||
      ![r.beforeCredits, r.afterCredits, r.at, r.revision].every(n => Number.isSafeInteger(n) && n >= 0) ||
      r.afterCredits !== r.beforeCredits + 200) return null;
  return { ...r };
}

// Presentation only. No grants, database writes or gameplay balance mutations.
export function createRewardNotice({ document, storage, celebrate = () => {}, reducedMotion = () => false,
  requestFrame = requestAnimationFrame, cancelFrame = cancelAnimationFrame }) {
  const $ = id => document.getElementById(id), dialog = $('reward-dialog');
  let uid = null, pending = null, frame = null, shown = new Set();
  function stop() { if (frame !== null) cancelFrame(frame); frame = null; }
  function finish() {
    stop();
    if (pending) $('reward-count').textContent = pending.afterCredits.toLocaleString('en-US');
  }
  dialog.addEventListener('close', finish);
  $('reward-close').addEventListener('click', () => { finish(); celebrate(); dialog.close(); });
  return {
    session(nextUid) {
      stop(); if (dialog.open) dialog.close(); uid = nextUid; pending = null; shown = new Set();
    },
    update(rewards) {
      const next = reopeningNotice(rewards);
      if (JSON.stringify(next) !== JSON.stringify(pending)) pending = next;
    },
    flush({ ready, currentCredits }) {
      if (!ready || !uid || !pending || dialog.open) return;
      const key = `small-mary:reward-seen:${uid}:${pending.id}`;
      if (shown.has(key)) return;
      try { if (storage?.getItem(key) === 'true') { shown.add(key); return; } } catch {}
      shown.add(key);
      try { storage?.setItem(key, 'true'); } catch {}
      $('reward-before').textContent = pending.beforeCredits.toLocaleString('en-US');
      $('reward-count').textContent = pending.beforeCredits.toLocaleString('en-US');
      $('reward-current').textContent = currentCredits.toLocaleString('en-US');
      dialog.showModal(); celebrate();
      const receipt = pending;
      if (reducedMotion()) { finish(); return; }
      let start;
      const tick = time => {
        if (!dialog.open || receipt !== pending) { finish(); return; }
        start ??= time;
        const progress = Math.min(1, (time - start) / 1200);
        $('reward-count').textContent = (receipt.beforeCredits + Math.floor(receipt.amount * (1 - (1 - progress) ** 3))).toLocaleString('en-US');
        if (progress < 1) frame = requestFrame(tick); else frame = null;
      };
      frame = requestFrame(tick);
    },
  };
}
