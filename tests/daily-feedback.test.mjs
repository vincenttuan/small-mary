import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
const source = await readFile(new URL('../js/player.js', import.meta.url), 'utf8');
const handler = source.slice(source.indexOf("$('daily-checkin').addEventListener"), source.indexOf("$('sound').addEventListener"));
function fixture() {
  let resolve, reject, click;
  const pending = new Promise((a,b) => { resolve = a; reject = b; });
  const shown = [], messages = [], errors = [];
  const context = vm.createContext({ dailyBusy: false, dailyRecord: null,
    $: id => ({ disabled: false, open: false, addEventListener: (_, fn) => { click = fn; } }),
    rewardNotice: { daily: r => shown.push(r) }, renderDailyCheckIn() {}, message: m => messages.push(m),
    act: async fn => { try { await fn(); } catch (error) { errors.push(error.message); } },
    change: action => { assert.equal(action, 'checkIn'); return pending; },
  });
  vm.runInContext(handler, context);
  return { click, resolve, reject, shown, messages, errors, context };
}
test('daily button responds immediately but never shows points before backend confirmation', async () => {
  const f = fixture(), done = f.click();
  assert.equal(f.context.dailyBusy, true); assert.equal(f.shown.length, 0);
  assert.match(f.messages[0], /確認/);
  f.resolve({ kind: 'checkIn', amount: 150, day: '2026-12-16' }); await done;
  assert.equal(f.shown[0].amount, 150); assert.equal(f.context.dailyBusy, false);
});
test('failed daily claim clears busy state without showing an unearned bonus animation', async () => {
  const f = fixture(), done = f.click(); f.reject(new Error('今天已領取')); await done;
  assert.equal(f.shown.length, 0); assert.equal(f.context.dailyRecord, null); assert.equal(f.context.dailyBusy, false);
  assert.match(f.errors[0], /已領取/);
});
