import { connectAccount } from './account.js?v=retro21';
import { isLineBrowser, externalGameUrl, chromeGameUrl } from './external-browser.js?v=retro21';
const $ = id => document.getElementById(id);

export async function bootAccountUI(callbacks) {
  let account;
  function showError(error) {
    const messages = {
      'auth/popup-blocked': '請允許 Google 登入視窗，並使用外部 Chrome 或 Safari 開啟。',
      'auth/popup-closed-by-user': '登入視窗已關閉，可再次按 Google 登入。',
      'auth/unauthorized-domain': '此網址尚未完成登入設定，請聯絡管理員。',
      'auth/network-request-failed': '網路連線失敗，請恢復連線後重試。',
    };
    $('login-error').textContent = messages[error.code] || error.message || '登入暫時無法使用，請稍後重試。';
  }
  const externalUrl = externalGameUrl(location.href);
  $('external-open').href = externalUrl;
  $('external-chrome').href = chromeGameUrl(location.href, navigator.userAgent);
  $('external-url').value = externalUrl;
  $('external-copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(externalUrl); $('external-status').textContent = '已複製，請貼到 Chrome 開啟。'; }
    catch { $('external-url').select(); $('external-status').textContent = '請長按或按 Ctrl+C 複製網址。'; }
  });
  $('logout').addEventListener('click', () => account?.logout().catch(showError));
  $('login').addEventListener('click', () => {
    $('login-error').textContent = '';
    account?.login().catch(showError);
  });
  if (isLineBrowser(navigator.userAgent)) {
    $('login').hidden = true; $('browser-help').open = true;
    $('login-intro').textContent = '請先用外部 Chrome 開啟，再登入 Google。若未安裝 Chrome，也可使用外部 Safari 或預設瀏覽器。';
    return;
  }
  try {
    account = await connectAccount({
      onSession(user, loading) {
        $('login-panel').hidden = !!user; $('account-bar').hidden = !user;
        $('account-name').textContent = user?.name || '';
        $('login').disabled = loading || !account;
        $('login').textContent = loading ? '正在讀取帳號…' : '使用 Google 帳號登入';
        callbacks.onSession(user, loading);
      },
      onState: callbacks.onState,
      onConnection(online) {
        $('connection').textContent = online ? '雲端已連線' : '離線，暫停遊戲';
        callbacks.onConnection(online);
      },
      onError(error) {
        showError(error); callbacks.onError(error);
        $('login-panel').hidden = false; $('login').disabled = !account;
        $('login').textContent = '重新登入 Google';
      },
    });
    callbacks.onReady(account);
    $('login').disabled = false; $('login').textContent = '使用 Google 帳號登入';
  } catch (error) {
    showError(error); callbacks.onError(error);
    $('login').textContent = '登入載入失敗，請重新整理';
  }
}
