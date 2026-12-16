import { connectAccount } from './account.js?v=f2d3bb143e197dd9';
import { createAnnouncement } from './announcement.js?v=f2d3bb143e197dd9';
import { setupLeaderboard } from './leaderboard-ui.js?v=f2d3bb143e197dd9';
import { isLineBrowser, externalGameUrl, chromeGameUrl, openChromeFromLine } from './external-browser.js?v=f2d3bb143e197dd9';
const $ = id => document.getElementById(id);

export async function bootAccountUI(callbacks) {
  let account;
  const avatar = $('account-avatar');
  avatar.addEventListener('error', () => { avatar.hidden = true; });
  let noticeStorage;
  try { noticeStorage = localStorage; } catch {}
  const announcement = createAnnouncement({ document, storage: noticeStorage });
  const leaderboard = setupLeaderboard({ document, onVisibility: visible => account?.watchLeaderboard(visible) });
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
  $('logout').addEventListener('click', async () => {
    if (!account || $('login').dataset.authBusy) return;
    $('login').dataset.authBusy = 'true';
    try { await account.logout(); } catch (error) { showError(error); }
    finally { delete $('login').dataset.authBusy; }
  });
  $('login').addEventListener('click', async () => {
    if (!account || $('login').dataset.authBusy) return;
    $('login-error').textContent = '';
    $('login').dataset.authBusy = 'true';
    try { await account.login(); } catch (error) { showError(error); }
    finally { delete $('login').dataset.authBusy; }
  });
  if (isLineBrowser(navigator.userAgent)) {
    $('login').hidden = true; $('browser-help').open = true;
    let handedOff = document.hidden;
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) handedOff = true;
    });
    const requested = openChromeFromLine({ userAgent: navigator.userAgent, href: location.href,
      navigate: url => location.replace(url), isHidden: () => handedOff || document.hidden });
    $('login-intro').textContent = requested
      ? '正在嘗試用外部 Chrome 開啟。若沒有跳轉，請按下方「用 Chrome 開啟」；也可複製網址到外部瀏覽器。'
      : '請按下方「用 Chrome 開啟」，再登入 Google；也可複製網址到外部瀏覽器。';
    return;
  }
  try {
    account = await connectAccount({
      onSession(user, loading) {
        announcement.session(user?.uid || null);
        leaderboard.session(user);
        $('login-panel').hidden = !!user; $('account-bar').hidden = !user;
        $('account-name').textContent = user?.name || '';
        $('account-name').title = user?.name || '';
        avatar.hidden = true;
        avatar.removeAttribute('src');
        if (/^https:\/\/[a-zA-Z0-9.-]+\.(googleusercontent|ggpht)\.com\//.test(user?.photoURL || '')) {
          avatar.src = user.photoURL;
          avatar.hidden = false;
        }
        $('exhausted').textContent = user?.developer
          ? '開發者測試帳號：餘額為 0 且本局已結算時，自動補至 500 分。'
          : '餘額不足 5 分。今天尚未打卡時，可按「每日打卡」領取 150 點。';
        $('login').disabled = loading || !account;
        $('login').textContent = loading ? '正在讀取帳號…' : '使用 Google 帳號登入';
        callbacks.onSession(user, loading);
      },
      onState: callbacks.onState,
      onRewards: callbacks.onRewards,
      onDaily: callbacks.onDaily,
      onGifts: callbacks.onGifts,
      onClock: callbacks.onClock,
      onService(status) { announcement.update(status); callbacks.onService?.(status); },
      onLeaderboard: (rows, error) => leaderboard.update(rows, error),
      onLeaderboardPresence: value => leaderboard.presence(value),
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
    callbacks.onReady({ ...account, dismissAnnouncement: announcement.dismiss });
    account.watchLeaderboard($('leaderboard-dialog').open);
    $('login').disabled = false; $('login').textContent = '使用 Google 帳號登入';
  } catch (error) {
    showError(error); callbacks.onError(error);
    $('login').textContent = '登入載入失敗，請重新整理';
  }
}
