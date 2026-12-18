import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const source = (await readFile(new URL('../js/account-ui.js', import.meta.url), 'utf8'))
  .replace(/^import .*;\r?\n/gm, '').replace('export async function', 'async function');
async function fixture(bootError) {
  const elements = new Map(), actions = [];
  const element = id => {
    if (!elements.has(id)) elements.set(id, { hidden: false, disabled: false, dataset: {}, events: {},
      addEventListener(name, callback) { this.events[name] = callback; }, removeAttribute() {}, setAttribute() {} });
    return elements.get(id);
  };
  let observer;const usageSeen=[],usageKeys=[];
  const service = { watchLeaderboard() {}, retryLoad: () => actions.push('reload-account'),
    login: () => actions.push('google-login'), logout: () => actions.push('logout') };
  const context = vm.createContext({
    document: { getElementById: element, querySelectorAll: () => [], addEventListener() {} },
    location: { href: 'https://example.invalid/player.html', reload: () => actions.push('reload-page') },
    navigator: { userAgent: 'test' }, setTimeout, clearTimeout,
    createAnnouncement: () => ({ session() {}, update() {}, dismiss() {} }),
    createLoginPrompt: () => ({ session() {} }),
    createUsageNotice: options => ({ observe(value) {usageSeen.push(value);}, refresh() {usageKeys.push(options.getAccountKey());} }),
    setupLeaderboard: () => ({ session() {}, update() {}, presence() {} }),
    isLineBrowser: () => false, externalGameUrl: x => x, chromeGameUrl: x => x,
    connectAccount: async options => { observer = options; if (bootError) throw bootError; return service; },
  });
  vm.runInContext(source + '\nglobalThis.boot = bootAccountUI;', context);
  await context.boot({ onReady() {}, onSession() {}, onState() {}, onError() {} });
  return { element, observer, actions, usageSeen, usageKeys };
}
test('account read failure offers reload without another Google popup; fresh state clears error', async () => {
  const f = await fixture();
  f.observer.onSession({ uid: 'preview', name: '測試' }, false);
  f.observer.onError(new Error('connection delayed'));
  assert.equal(f.element('login').textContent, '重新載入帳號');
  await f.element('login').events.click();
  assert.deepEqual(f.actions, ['reload-account']);
  f.observer.onState({ credits: 500 }, 1);
  assert.equal(f.element('login-panel').hidden, true);
  assert.equal(f.element('login-error').textContent, '');
});
test('shared-login retry still opens Google even when account reload was offered', async () => {
  const f = await fixture();
  f.observer.onSession({ uid: 'preview', name: '測試' }, false);
  f.observer.onError(new Error('delayed'));
  await f.element('arcade-login-retry').events.click();
  assert.deepEqual(f.actions, ['google-login']);
});
test('auth initialization failure has an enabled reload control', async () => {
  const f = await fixture(Object.assign(new Error('timed out'), { code: 'arcade/initialization-timeout' }));
  assert.equal(f.element('login').disabled, false);
  assert.equal(f.element('login').textContent, '重新連線並載入');
  await f.element('login').events.click();
  assert.deepEqual(f.actions, ['reload-page']);
});
test('unknown secondary session is shown as loading, never signed out or missing sync', async () => {
  const f = await fixture();
  f.observer.onSharedSessions([{ googleSubject: 'same', loading: false }, { loading: true }]);
  assert.match(f.element('arcade-auth-text').textContent, /確認中/);
  assert.equal(f.element('arcade-login-retry').hidden, true);
  f.observer.onSharedSessions([{ googleSubject: 'same' }, { errorCode: 'auth/network-request-failed' }]);
  assert.match(f.element('arcade-auth-text').textContent, /尚未恢復/);
});

test('usage view follows Google account identity separately from score and sign-in errors',async()=>{
  const f=await fixture();f.observer.onUsageAccount('google-account-one');const usage={status:'ok',warning:true};f.observer.onUsage(usage);
  f.observer.onUsageAccount(null);f.observer.onUsageAccount('google-account-two');
  assert.deepEqual(f.usageKeys,['google-account-one',null,'google-account-two']);assert.deepEqual(f.usageSeen,[usage]);assert.deepEqual(f.actions,[]);
});
