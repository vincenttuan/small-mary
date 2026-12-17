import { dailyReceipt } from './daily-check-in.js?v=0e9d64dd2bf9d8d8';
const CAMPAIGN = 'reopening-20261216';

export function incomingGift(receipt, uid) {
  if (!receipt || receipt.direction !== 'received' || receipt.recipientUid !== uid ||
      typeof receipt.id !== 'string' || !receipt.id.startsWith('gift:') || typeof receipt.senderName !== 'string' ||
      ![receipt.amount, receipt.beforeCredits, receipt.afterCredits, receipt.at, receipt.revision].every(n => Number.isSafeInteger(n) && n >= 0) ||
      receipt.amount < 50 || receipt.amount % 50 || receipt.afterCredits !== receipt.beforeCredits + receipt.amount) return null;
  return { ...receipt, kind: 'gift' };
}

export function reopeningNotice(rewards) {
  const r = rewards?.[CAMPAIGN];
  if (!r || r.id !== CAMPAIGN || r.amount !== 200 ||
      ![r.beforeCredits, r.afterCredits, r.at, r.revision].every(n => Number.isSafeInteger(n) && n >= 0) ||
      r.afterCredits !== r.beforeCredits + 200) return null;
  return { ...r };
}

// Presentation only. No grants, database writes or gameplay balance mutations.
export function createRewardNotice({ document, storage, celebrate = () => {}, reducedMotion = () => false,
  onPresented = () => {}, onClosed = () => {}, setTimer = setTimeout, clearTimer = clearTimeout,
  requestFrame = requestAnimationFrame, cancelFrame = cancelAnimationFrame }) {
  const $ = id => document.getElementById(id), dialog = $('reward-dialog');
  let uid = null, pending = null, frame = null, timer = null, closing = false, shown = new Set();
  const queue = new Map();
  function stop() { if (frame !== null) cancelFrame(frame); frame = null; }
  function finish() {
    stop();
    if (pending) $('reward-count').textContent = pending.afterCredits.toLocaleString('en-US');
  }
  function close() { finish(); if (timer !== null) clearTimer(timer); timer = null; if (dialog.open) { closing = true; dialog.close(); } }
  dialog.addEventListener('close', () => { closing = false; finish(); if (timer !== null) clearTimer(timer); timer = null; onClosed(); });
  $('reward-close').addEventListener('click', close);
  function enqueue(receipt) { if (receipt) queue.set(receipt.id, receipt); }
  return {
    session(nextUid) {
      uid = nextUid; queue.clear(); close(); pending = null; shown = new Set();
    },
    update(rewards) { enqueue(reopeningNotice(rewards)); },
    daily(receipt) { enqueue(dailyReceipt(receipt)); },
    gifts(receipts) { for (const receipt of Object.values(receipts || {})) enqueue(incomingGift(receipt, uid)); },
    flush({ ready, currentCredits }) {
      if (!ready || !uid || dialog.open || closing) return;
      pending = null;
      for (const [id, receipt] of queue) {
        queue.delete(id);
        const key = `small-mary:reward-seen:${uid}:${id}`;
        let seen = shown.has(key);
        try { seen ||= storage?.getItem(key) === 'true'; } catch {}
        if (!seen) { pending = receipt; break; }
      }
      if (!pending) return;
      const key = `small-mary:reward-seen:${uid}:${pending.id}`;
      shown.add(key);
      try { storage?.setItem(key, 'true'); } catch {}
      const gift = pending.kind === 'gift', daily = !gift && pending.amount === 150;
      $('reward-title').textContent = gift ? '收到朋友的贈分！' : daily ? '每日打卡成功！' : '遊戲重新開放！';
      $('reward-description').textContent = gift ? `${pending.senderName} 送給你 ${pending.amount} 分，已加入帳號！` : daily ? '今天的 150 點已加入你的帳號，明天再來！' : '感謝你的耐心等待，已為你的帳號補發 200 點。';
      $('reward-plus').textContent = `＋${pending.amount}`;
      $('reward-label').textContent = gift ? '入帳時 Credits' : daily ? '打卡時 Credits' : '補發時 Credits';
      $('reward-note').textContent = gift ? '分數已自動入帳，無須再次領取。可在贈送視窗查看紀錄。' : daily ? `${pending.day} · 每天限領一次 · 台灣時間 00:00 換日` : '200 點已入帳，每個既有帳號限補發一次。';
      $('reward-close').textContent = '繼續遊戲';
      $('reward-before').textContent = pending.beforeCredits.toLocaleString('en-US');
      $('reward-count').textContent = pending.beforeCredits.toLocaleString('en-US');
      $('reward-current').textContent = currentCredits.toLocaleString('en-US');
      dialog.showModal(); celebrate(); onPresented(pending);
      timer = setTimer(close, 6000);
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
