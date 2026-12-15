import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { withImmediateFeedback } from '../js/action-feedback.js';
import { initialState, guessMultiplier } from '../js/core.js';

// Execute the production click handler with controlled network, sound and
// cooldown clocks, so a UI ordering regression cannot hide behind engine tests.
const source = await readFile(new URL('../js/player.js', import.meta.url), 'utf8');
const handler = source.slice(source.indexOf('async function onGuess('), source.indexOf("$('guess-small').addEventListener"));
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const flush = () => new Promise(resolve => setImmediate(resolve));
function fixture(won) {
  const network = deferred(), sound = deferred(), cooldown = deferred();
  const ui = { messages: [], bonus: 10, busy: false, cooldownStarted: false, lostSound: false };
  const state = initialState(); state.bonus = 10;
  const outcome = { number: won ? 9 : 2, won, multiplier: 2, previousBonus: 10 };
  const context = vm.createContext({
    state, guessPreviewBonus: null, guessPreviewMultiplier: null, guessInProgress: false,
    guessMultiplier, withImmediateFeedback, activeIndex: 0,
    reducedMotion: { matches: false }, document: { hidden: false },
    guessRun: { pause() {} }, $: () => ({ classList: { add() {}, remove() {} } }),
    syncWinReminder() {}, showGuessNumber(number, lit) { ui.number = lit ? number : null; },
    center(title) { ui.title = title; }, message(text) { ui.messages.push(text); },
    format: String, highlight() {}, stopSounds() {},
    playSound(name) { if (name === 'NoBingo') ui.lostSound = true; },
    render() { ui.bonus = context.guessPreviewBonus ?? state.bonus; },
    async act(action) { ui.busy = true; try { await action(); } finally { ui.busy = false; } },
    async change(action, args) {
      assert.equal(action, 'guess'); assert.equal(args.choice, 'big');
      await network.promise; state.bonus = won ? 20 : 0; return outcome;
    },
    playRunTimeline(run, progress, { signal }) {
      progress(0);
      return new Promise(resolve => {
        signal.addEventListener('abort', resolve, { once: true });
        sound.promise.then(() => { if (!signal.aborted) progress(1); resolve(); });
      });
    },
    waitForServer() { ui.cooldownStarted = true; return cooldown.promise; },
  });
  vm.runInContext(handler, context);
  return { network, sound, cooldown, ui, run: () => context.onGuess('big') };
}
for (const won of [true, false]) test(`confirmed ${won ? 'win' : 'loss'} is revealed at Run end before the next-action cooldown`, async () => {
  const f = fixture(won), done = f.run();
  f.network.resolve(); await flush();
  assert.equal(f.ui.bonus, 10); assert.equal(f.ui.cooldownStarted, false);
  f.sound.resolve(); await flush();
  assert.equal(f.ui.bonus, won ? 20 : 0);
  assert.ok(f.ui.messages.at(-1).includes(won ? '猜中' : '猜錯'));
  assert.equal(f.ui.number, won ? 9 : 2);
  assert.equal(f.ui.lostSound, !won);
  assert.equal(f.ui.cooldownStarted, true); assert.equal(f.ui.busy, true);
  f.cooldown.resolve(); await done; assert.equal(f.ui.busy, false);
});
test('a genuinely late server result remains unknown until confirmed, then reveals before cooldown', async () => {
  const f = fixture(true), done = f.run();
  f.sound.resolve(); await flush();
  assert.equal(f.ui.bonus, 10); assert.equal(f.ui.number, null);
  assert.ok(f.ui.messages.at(-1).includes('等待伺服器'));
  f.network.resolve(); await flush();
  assert.equal(f.ui.bonus, 20); assert.ok(f.ui.messages.at(-1).includes('猜中'));
  assert.equal(f.ui.busy, true);
  f.cooldown.resolve(); await done;
});
