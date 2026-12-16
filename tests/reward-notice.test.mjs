import test from 'node:test';
import assert from 'node:assert/strict';
import { createRewardNotice, reopeningNotice, incomingGift } from '../js/reward-notice.js';
const id = 'reopening-20261216';
const rewards = { [id]: { id, amount: 200, beforeCredits: 300, afterCredits: 500, at: 1000, revision: 2 } };
function fixture(storage = new Map(), reducedMotion = false) {
  let n = 0, sounds = 0;
  const frames = new Map(), elements = new Map(), timers = new Map();
  const el = id => {
    if (!elements.has(id)) {
      const listeners = {};
      elements.set(id, { textContent: '', open: false, addEventListener(type, fn) { listeners[type] = fn; },
        showModal() { this.open = true; }, close() { this.open = false; listeners.close?.(); },
        click() { listeners.click?.(); } });
    } return elements.get(id);
  };
  const notice = createRewardNotice({ document: { getElementById: el },
    storage: { getItem: k => storage.get(k), setItem: (k,v) => storage.set(k,v) },
    reducedMotion: () => reducedMotion, celebrate: () => sounds++,
    setTimer: (fn, ms) => { timers.set(++n, { fn, ms }); return n; }, clearTimer: id => timers.delete(id),
    requestFrame: fn => { frames.set(++n, fn); return n; }, cancelFrame: key => frames.delete(key) });
  notice.session('user-a'); notice.update(rewards);
  return { notice, el, frames, timers, storage, sounds: () => sounds,
    tick(time) { const active = [...frames.values()]; frames.clear(); active.forEach(fn => fn(time)); } };
}
test('reward notification waits for idle state and animates the confirmed receipt without changing credits', () => {
  const f = fixture();
  f.notice.flush({ ready: false, currentCredits: 490 }); assert.equal(f.el('reward-dialog').open, false);
  f.notice.flush({ ready: true, currentCredits: 490 }); assert.equal(f.el('reward-dialog').open, true);
  assert.equal(f.el('reward-current').textContent, '490');
  f.tick(0); f.tick(600); assert.ok(Number(f.el('reward-count').textContent) > 300);
  f.notice.update(structuredClone(rewards)); f.tick(1200);
  assert.equal(f.el('reward-count').textContent, '500'); assert.equal(rewards[id].afterCredits, 500);
  assert.equal(f.frames.size, 0); assert.equal(f.sounds(), 1);
});

test('confirmed daily check-in animates 150 points and automatically closes without another claim', () => {
  const f = fixture(); f.notice.update(null);
  f.notice.session('daily-player');
  const receipt = { id: 'daily-2026-12-16', day: '2026-12-16', amount: 150,
    beforeCredits: 500, afterCredits: 650, at: Date.parse('2026-12-16T00:00:00Z'), revision: 2 };
  f.notice.daily(receipt); f.notice.flush({ ready: true, currentCredits: 650 });
  assert.equal(f.el('reward-plus').textContent, '＋150');
  assert.equal(f.el('reward-title').textContent, '每日打卡成功！');
  f.tick(0); f.tick(1200); assert.equal(f.el('reward-count').textContent, '650');
  const timer = [...f.timers.values()][0]; assert.equal(timer.ms, 6000); timer.fn();
  assert.equal(f.el('reward-dialog').open, false); assert.equal(f.timers.size, 0);
  f.notice.daily(receipt); f.notice.flush({ ready: true, currentCredits: 650 });
  assert.equal(f.el('reward-dialog').open, false);
});
test('refresh and repeated snapshots never replay a seen notice; another account gets its own notice', () => {
  const f = fixture(); f.notice.flush({ ready: true, currentCredits: 500 }); f.el('reward-close').click();
  f.notice.update(rewards); f.notice.flush({ ready: true, currentCredits: 500 });
  assert.equal(f.el('reward-dialog').open, false);
  const reload = fixture(f.storage); reload.notice.flush({ ready: true, currentCredits: 500 });
  assert.equal(reload.el('reward-dialog').open, false);
  reload.notice.session('user-b'); reload.notice.update(rewards); reload.notice.flush({ ready: true, currentCredits: 500 });
  assert.equal(reload.el('reward-dialog').open, true);
});
test('reduced motion shows the final receipt immediately; logout cancels animation and closes notice', () => {
  const f = fixture(new Map(), true); f.notice.flush({ ready: true, currentCredits: 500 });
  assert.equal(f.el('reward-count').textContent, '500'); assert.equal(f.frames.size, 0);
  const animated = fixture(); animated.notice.flush({ ready: true, currentCredits: 500 });
  animated.notice.session(null); assert.equal(animated.el('reward-dialog').open, false); assert.equal(animated.frames.size, 0);
});
test('missing or malformed reward receipts do not show a grant', () => {
  for (const r of [null, {}, { ...rewards[id], amount: 999 }, { ...rewards[id], afterCredits: 999 }, { ...rewards[id], revision: -1 }]) {
    assert.equal(reopeningNotice({ [id]: r }), null);
  }
});

test('incoming gifts animate once, including 150, and never masquerade as daily claims', () => {
  const f=fixture(); f.notice.session('receiver');
  const receipt={id:'gift:sender:request',direction:'received',recipientUid:'receiver',senderName:'朋友',amount:150,beforeCredits:500,afterCredits:650,at:1000,revision:1};
  f.notice.gifts({one:receipt}); f.notice.flush({ready:true,currentCredits:650});
  assert.equal(f.el('reward-title').textContent,'收到朋友的贈分！');
  assert.match(f.el('reward-description').textContent,/朋友/);
  f.tick(0); f.tick(1200); assert.equal(f.el('reward-count').textContent,'650');
  f.el('reward-close').click(); f.notice.gifts({one:receipt}); f.notice.flush({ready:true,currentCredits:650});
  assert.equal(f.el('reward-dialog').open,false);
  for(const patch of [{amount:51},{afterCredits:900},{direction:'sent'},{recipientUid:'another'}]) assert.equal(incomingGift({...receipt,...patch},'receiver'),null);
});
