import test from 'node:test';
import assert from 'node:assert/strict';
import { createAnnouncement } from '../js/announcement.js';
function fixture(storage = new Map()) {
  let n = 0; const timers = new Map(), elements = new Map(), events = {};
  const el = id => {
    if (!elements.has(id)) elements.set(id, { hidden: true, addEventListener(type, fn) { this[type] = fn; } });
    return elements.get(id);
  };
  const document = { hidden: false, getElementById: el, addEventListener: (type, fn) => { events[type] = fn; } };
  const notice = createAnnouncement({ document, storage: { getItem: k => storage.get(k), setItem: (k,v) => storage.set(k,v) },
    setTimer: (fn, ms) => { timers.set(++n, {fn,ms}); return n; }, clearTimer: id => timers.delete(id) });
  return { notice, timers, el, document, events, storage };
}
const status = { gameEnabled: true, rewardCampaignId: 'reopening-20261216' };
test('optional announcement auto-dismisses after eight seconds and stays closed after refresh or account changes', () => {
  const f = fixture(); f.notice.update(status); assert.equal(f.el('reopening-notice').hidden, false);
  const timer = [...f.timers.values()][0]; assert.equal(timer.ms, 8000); timer.fn();
  assert.equal(f.el('reopening-notice').hidden, true);
  f.notice.session('another-player'); f.notice.update(status); assert.equal(f.el('reopening-notice').hidden, true);
  const reload = fixture(f.storage); reload.notice.update(status); assert.equal(reload.el('reopening-notice').hidden, true);
});
test('having seen the reward already hides the banner; necessary notices remain untouched', () => {
  const f = fixture(new Map([['small-mary:reward-seen:user-a:reopening-20261216', 'true']]));
  f.el('maintenance-notice').hidden = false; f.el('storage-warning').hidden = false;
  f.notice.session('user-a'); f.notice.update(status);
  assert.equal(f.el('reopening-notice').hidden, true);
  f.notice.dismiss(); f.notice.update({ gameEnabled: false });
  assert.equal(f.el('maintenance-notice').hidden, false); assert.equal(f.el('storage-warning').hidden, false);
});
test('manual close works immediately and background time does not mark an unseen banner read', () => {
  const f = fixture(); f.document.hidden = true; f.notice.update(status); assert.equal(f.timers.size, 0);
  f.document.hidden = false; f.events.visibilitychange(); assert.equal(f.timers.size, 1);
  f.el('reopening-close').click(); assert.equal(f.timers.size, 0); assert.equal(f.el('reopening-notice').hidden, true);
});
