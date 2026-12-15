import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { withImmediateFeedback } from '../js/action-feedback.js';
import { initialState } from '../js/core.js';
const source = await readFile(new URL('../js/player.js', import.meta.url), 'utf8');
const handler = source.slice(source.indexOf('async function playSelectedRound('), source.indexOf("$('spin').addEventListener"));
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const flush = () => new Promise(resolve => setImmediate(resolve));

test('normal winning Spin unlocks Big/Small immediately after Run and confirmation', async () => {
  const server = deferred(), run = deferred(), neverReady = deferred();
  const state = initialState(); let busy = true, bigEnabled = false;
  const context = vm.createContext({
    state, spinInProgress: false, spinPreviewBets: null, spinPreviewHistory: null,
    withImmediateFeedback, format: String, center() {}, message() {}, highlight() {}, playSound() {}, stopRun() {},
    render() { bigEnabled = !busy && !context.spinInProgress && state.bonus > 0; },
    async change(action) { assert.equal(action, 'playSelection'); await server.promise; state.bonus = 100; return { index: 3, kind: 'win', win: 100, label: 'BAR' }; },
    animateTo: () => run.promise,
    waitForServer: () => neverReady.promise,
  });
  vm.runInContext(handler, context);
  const done = context.playSelectedRound([1,0,0,0,0,0,0,0]).finally(() => { busy = false; context.render(); });
  server.resolve(); await flush(); assert.equal(bigEnabled, false);
  run.resolve(); await flush(); assert.equal(bigEnabled, true);
  await done;
});
