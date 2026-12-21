import { connectAccount } from './account.js?v=0caebdd6066d0c2d';
import { createAnnouncement } from './announcement.js?v=0caebdd6066d0c2d';
import { setupLeaderboard } from './leaderboard-ui.js?v=0caebdd6066d0c2d';
import { isLineBrowser, externalGameUrl, chromeGameUrl, openChromeFromLine } from './external-browser.js?v=0caebdd6066d0c2d';
import { createLoginPrompt } from './login-prompt.js?v=0caebdd6066d0c2d';
import { createUsageNotice } from './arcade-usage.js?v=0caebdd6066d0c2d';
const $ = id => document.getElementById(id);

export async function bootAccountUI(callbacks) {
  let account, signedInUser = null, bootFailed = false, loadRecovery = false;
  let usageAccount = null;
  let usageNotice = { observe() {}, refresh() {} };
  try { usageNotice = createUsageNotice({ container: $('usage-notice'), gameId: 'small-mary', getAccountKey: () => usageAccount }); } catch { /* advisory only */ }
  const loginPrompt = createLoginPrompt({ dialog: $('login-dialog'), panel: $('login-panel'), opener: $('login-open'), later: $('login-later') });
  let syncStatus = 'idle', syncTimer, retryAction = 'login';
  function syncNotice(text, retry = false, timeout = 0) {
    clearTimeout(syncTimer);
    $('arcade-auth-text').textContent = text;
    $('arcade-auth-notice').hidden = !text;
    $('arcade-login-retry').hidden = !retry;
    $('arcade-login-retry').textContent = retryAction === 'logout' ? '重試登出三款' : '同步三款登入';
    if (timeout) syncTimer = setTimeout(() => { $('arcade-auth-notice').hidden = true; }, timeout);
  }
  function onSyncStatus({ status, failed = [] }) {
    syncStatus = status;
    if (status === 'syncing') retryAction = 'login';
    if (status === 'signing-out') retryAction = 'logout';
    const busy = ['syncing', 'signing-out'].includes(status);
    document.querySelectorAll('.arcade-game-links a, .lobby-link').forEach(link => {
      if (busy) link.setAttribute('aria-disabled', 'true'); else link.removeAttribute('aria-disabled');
    });
    if (status === 'syncing') syncNotice('正在同步三款遊戲登入，完成後即可切換…');
    if (status === 'ready') syncNotice('三款遊戲登入已完成，可以直接切換。', false, 6000);
    if (status === 'signing-out') syncNotice('正在登出三款遊戲…');
    if (status === 'signed-out') syncNotice('三款遊戲已登出。', false, 4000);
    if (status === 'partial') syncNotice(`${failed.map(game => game.title).join('、')} 尚未完成登入，請重試。`, true);
  }
  document.addEventListener('click', event => {
    if (['syncing', 'signing-out'].includes(syncStatus) && event.target.closest('.arcade-game-links a, .lobby-link')) event.preventDefault();
  }, { capture: true });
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
    if (error.code?.startsWith('arcade/') || ['partial', 'error'].includes(syncStatus)) syncNotice($('login-error').textContent, true);
  }
  const externalUrl = externalGameUrl(location.href);
  $('external-open').href = externalUrl;
  $('external-chrome').href = chromeGameUrl(location.href, navigator.userAgent);
  $('external-url').value = externalUrl;
  $('external-copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(externalUrl); $('external-status').textContent = '已複製，請貼到 Chrome 開啟。'; }
    catch { $('external-url').select(); $('external-status').textContent = '請長按或按 Ctrl+C 複製網址。'; }
  });
  const logout = async () => {
    if (!account || $('login').dataset.authBusy) return;
    $('login').dataset.authBusy = 'true';
    try { await account.logout(); } catch (error) { showError(error); }
    finally { delete $('login').dataset.authBusy; }
  };
  $('logout').addEventListener('click', logout);
  const login = async (forceAuth = false) => {
    if (bootFailed) { location.reload(); return; }
    if (!account || $('login').dataset.authBusy) return;
    $('login-error').textContent = '';
    if (signedInUser && loadRecovery && !forceAuth) { account.retryLoad(); return; }
    $('login').dataset.authBusy = 'true';
    try { await account.login(); } catch (error) { showError(error); }
    finally { delete $('login').dataset.authBusy; }
  };
  $('login').addEventListener('click', () => login());
  $('arcade-login-retry').addEventListener('click', () => retryAction === 'logout' ? logout() : login(true));
  if (isLineBrowser(navigator.userAgent)) {
    loginPrompt.session(null, false);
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
      onUsage: usage => usageNotice.observe(usage),
      onUsageAccount(subject) { usageAccount = subject; usageNotice.refresh(); },
      onSyncStatus,
      onSharedSessions(sessions) {
        if (syncStatus !== 'idle') return;
        if (sessions.some(session => session.loading)) { syncNotice('其他遊戲登入狀態確認中，不影響目前遊戲。'); return; }
        if (sessions.some(session => session.errorCode)) { syncNotice('部分遊戲連線尚未恢復，可稍後重新同步登入。', true); return; }
        const subjects = sessions.map(session => session.googleSubject);
        if (subjects.some(Boolean) && (!subjects.every(Boolean) || new Set(subjects).size !== 1))
          syncNotice('尚未完成三款共用登入；同步一次後，即可使用相同 Google 帳號切換遊戲。', true);
        else syncNotice('');
      },
      onSession(user, loading) {
        signedInUser = user;
        announcement.session(user?.uid || null);
        leaderboard.session(user);
        loginPrompt.session(user, loading); $('account-bar').hidden = !user;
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
      onState(state, revision) {
        loadRecovery = false;
        $('login-error').textContent = '';
        if (signedInUser) $('login-panel').hidden = true;
        callbacks.onState(state, revision);
      },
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
        loadRecovery = !!signedInUser && !error.code?.startsWith('auth/');
        showError(error); callbacks.onError(error);
        $('login-panel').hidden = false; $('login').disabled = !account;
        if (!signedInUser) loginPrompt.session(null, false);
        $('login').textContent = loadRecovery ? '重新載入帳號' : '重新登入 Google';
      },
    });
    callbacks.onReady({ ...account, dismissAnnouncement: announcement.dismiss });
    account.watchLeaderboard($('leaderboard-dialog').open);
    $('login').disabled = false; $('login').textContent = '使用 Google 帳號登入';
  } catch (error) {
    showError(error); callbacks.onError(error);
    bootFailed = true;
    $('login').disabled = false;
    $('login').textContent = '重新連線並載入';
    loginPrompt.session(null, false);
  }
}
