import test from 'node:test';
import assert from 'node:assert/strict';
import { openAccount, readAccount, changeAccount } from '../js/account-state.js';
import { placeBet, clearBets, startSpin, settleSpin } from '../js/core.js';
import { isLineBrowser, externalGameUrl, chromeGameUrl } from '../js/external-browser.js';

test('one account receives 500 once and keeps its balance after login or reload', () => {
  let account = openAccount(null, 123);
  assert.equal(readAccount(account).credits, 500);
  account = changeAccount(account, s => placeBet(s, 0)).record;
  assert.equal(readAccount(openAccount(JSON.parse(JSON.stringify(account)), 456)).credits, 495);
  assert.equal(account.createdAt, 123); assert.equal(account.initialCredits, 500);
  const refunded = changeAccount(account, clearBets);
  assert.equal(refunded.state.credits, 500);
});
test('using all 500 does not regrant on subsequent account initialization', () => {
  let account = openAccount(null);
  for (let i = 0; i < 100; i++) {
    account = changeAccount(account, s => {
      placeBet(s, 0); startSpin(s, () => 2, String(i)); settleSpin(s, String(i), 0);
    }).record;
  }
  assert.equal(readAccount(openAccount(account)).credits, 0);
  assert.throws(() => changeAccount(account, s => placeBet(s, 0)), /不足/);
});
test('corrupt existing accounts fail closed instead of receiving another 500', () => {
  assert.throws(() => openAccount({}));
  assert.throws(() => openAccount({ ...openAccount(null), game: '{bad' }));
});
test('cloud JSON without null fields and empty history restores the same balance', () => {
  const record = openAccount(null);
  delete record.game.pending; delete record.game.lastGuess;
  delete record.game.rescueAt; delete record.game.history;
  const state = readAccount(record);
  assert.equal(state.credits, 500); assert.equal(state.pending, null);
  assert.deepEqual(state.history, []);
});
test('LINE detection does not trust a URL parameter as proof of external browsing', () => {
  const ua = 'Mozilla/5.0 (Linux; Android 14) Chrome/130 Mobile Line/14.1.0';
  assert.equal(isLineBrowser(ua), true);
  assert.equal(isLineBrowser('Mozilla/5.0 Chrome/130'), false);
  const url = externalGameUrl('https://vincenttuan.github.io/small-mary/player.html?token=discard');
  assert.equal(url, 'https://vincenttuan.github.io/small-mary/player.html?openExternalBrowser=1');
  assert.match(chromeGameUrl(url, ua), /package=com.android.chrome;/);
  assert.match(chromeGameUrl(url, 'iPhone'), /^googlechromes:\/\//);
});
