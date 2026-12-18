import { createArcadeAuth } from './arcade-auth.js?v=d19b8d374177cbef';
import { readAccount, isDeveloper } from './account-state.js?v=d19b8d374177cbef';
import { rankLeaderboard } from './leaderboard.js?v=d19b8d374177cbef';
import { createAccountStream } from './account-stream.js?v=d19b8d374177cbef';
import { sendBackend } from './backend-transport.js?v=d19b8d374177cbef';
import { createCooldownGate } from './cooldown-gate.js?v=d19b8d374177cbef';
import { createCommandConfirmation } from './command-confirmation.js?v=d19b8d374177cbef';
import { createPresence } from './presence.js?v=d19b8d374177cbef';

export async function connectAccount({ onSession, onState, onConnection, onError, onUsage = () => {}, onUsageAccount = () => {}, onLeaderboard = () => {}, onLeaderboardPresence = () => {}, onRewards = () => {}, onDaily = () => {}, onGifts = () => {}, onClock = () => {}, onService = () => {}, onSyncStatus = () => {}, onSharedSessions = () => {} }) {
  const sdk = 'https://www.gstatic.com/firebasejs/13.5.0/';
  const [appSdk, authSdk, dbSdk] = await Promise.all(
    ['firebase-app.js', 'firebase-auth.js', 'firebase-database.js'].map(file => import(sdk + file)));
  const arcade = await createArcadeAuth({ appSdk, authSdk, gameId: 'small-mary', migrateLegacyDefault: false, onSyncStatus });
  const { app, auth } = arcade, db = dbSdk.getDatabase(app);
  arcade.watch(onSharedSessions);
  let currentUser = null, generation = 0, revision = -1, pendingRequest = null;
  let stopLeaderboard, connected = false, enabled = false, endpoint = '';
  let serviceStatus = null, accountStream = null, retryLoad = () => {};
  let moderation = null, presence = null;
  const cooldown = createCooldownGate();
  const confirmation = createCommandConfirmation();
  let leaderboardRequested = false, stopLeaderboardPresence = null, leaderboardGeneration = 0;
  function watchLeaderboard(visible) {
    leaderboardRequested = visible;
    const watch = ++leaderboardGeneration;
    stopLeaderboard?.(); stopLeaderboard = null;
    stopLeaderboardPresence?.(); stopLeaderboardPresence = null;
    onLeaderboardPresence(null);
    if (!visible || !currentUser || revision < 0) return;
    const session = generation;
    stopLeaderboard = dbSdk.onValue(dbSdk.query(dbSdk.ref(db, 'leaderboard'), dbSdk.orderByChild('credits'), dbSdk.limitToLast(100)), snapshot => {
      if (session === generation && watch === leaderboardGeneration) onLeaderboard(rankLeaderboard(snapshot.val()));
    }, () => { if (session === generation && watch === leaderboardGeneration) onLeaderboard(null, '排行榜暫時無法載入，請關閉後重開再試。'); });
    if (isDeveloper(currentUser)) {
      stopLeaderboardPresence = dbSdk.onValue(dbSdk.ref(db, 'presence'), snapshot => {
        if (session === generation && watch === leaderboardGeneration && connected) onLeaderboardPresence(snapshot.val() || {});
      }, () => { if (session === generation && watch === leaderboardGeneration) onLeaderboardPresence(null); });
    }
  }
  dbSdk.onValue(dbSdk.ref(db, '.info/serverTimeOffset'), snapshot => {
    cooldown.clockOffset(snapshot.val());
    if (Number.isFinite(snapshot.val())) onClock(snapshot.val());
  });
  function updateService(status, resume = true) {
    serviceStatus = status;
    enabled = !moderation?.suspended && (status?.gameEnabled === true || (status?.gameEnabled === false && status?.developerTesting === true && isDeveloper(currentUser)));
    endpoint = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(status?.apiUrl || '') ? status.apiUrl : '';
    const notice = document.getElementById('maintenance-notice');
    notice.hidden = status?.gameEnabled === true && !moderation?.suspended;
    if (!notice.hidden) notice.textContent = moderation?.suspended ? '帳號已暫停：' + moderation.reason
      : status?.gameEnabled !== false ? '正在連線，確認遊戲服務狀態…'
      : enabled ? '維護測試中：目前僅開放開發者帳號，其他玩家仍暫停。'
      : status.message || '系統維護中，已暫停遊戲，現有存檔保留。';
    onConnection(connected && enabled);
    onService(status);
    if (resume) accountStream?.resume();
  }
  dbSdk.onValue(dbSdk.ref(db, '.info/connected'), snapshot => {
    connected = snapshot.val() === true; onConnection(connected && enabled);
    if (connected) accountStream?.retry();
    if (!connected) onLeaderboardPresence(null);
    else if (leaderboardRequested && currentUser && revision >= 0) watchLeaderboard(true);
  });
  dbSdk.onValue(dbSdk.ref(db, 'serviceStatus'), snapshot => {
    updateService(snapshot.val());
  });
  async function execute(command) {
    const player = currentUser, session = generation;
    if (!player || !endpoint) throw new Error('免費安全後端尚未完成部署，存檔已保留。');
    return sendBackend({ endpoint, command, getToken: () => player.getIdToken(),
      isCurrent: () => session === generation, onUsage });
  }
  authSdk.onAuthStateChanged(auth, async user => {
    const session = ++generation;
    accountStream?.close(); accountStream = null; retryLoad = () => {};
    presence?.close(); presence = null; moderation = null;
    ++leaderboardGeneration; stopLeaderboardPresence?.(); stopLeaderboardPresence = null; onLeaderboardPresence(null);
    stopLeaderboard?.(); currentUser = null; revision = -1; pendingRequest = null;
    try { onUsageAccount(null); } catch { /* advisory UI cannot interrupt auth */ }
    cooldown.reset(); confirmation.reset();
    updateService(serviceStatus);
    onSession(null, !!user);
    if (!user) return;
    try {
      if (!user.emailVerified || !user.providerData.some(provider => provider.providerId === 'google.com')) throw new Error('請使用已驗證的 Google 帳號登入。');
      currentUser = user;
      try { onUsageAccount(user.providerData.find(provider => provider.providerId === 'google.com')?.uid || null); } catch { /* advisory only */ }
      onSession({ uid: user.uid, name: user.displayName || '玩家', photoURL: user.photoURL || '', developer: isDeveloper(user) }, false);
      const openCommand = { action: 'open', args: {}, requestId: crypto.randomUUID() };
      function startStream() {
        accountStream?.close();
        accountStream = createAccountStream({ user,
          canOpen: () => connected && enabled && !!endpoint,
          open: () => execute(openCommand),
          subscribe: (next, fail) => dbSdk.onValue(dbSdk.ref(db, `players/${user.uid}`),
            snapshot => { if (session === generation) next(snapshot.val()); },
            error => { if (session === generation) fail(error); }),
          publish(record, response) {
            if (session !== generation || response.revision < revision) return;
            const first = revision < 0;
            revision = response.revision;
            if (record) {
              moderation = record.moderation || null;
              cooldown.observe(record); confirmation.observe(record);
              onRewards(record.rewards); onDaily(record.dailyCheckIn); onGifts(record.giftReceipts);
            } else cooldown.reply(response);
            onState(response.state, response.revision);
            updateService(serviceStatus, false);
            if (first) watchLeaderboard(leaderboardRequested);
            if (!presence && serviceStatus?.monitorEnabled) presence = createPresence(dbSdk, db, user.uid);
          },
          onError: error => { if (session === generation) onError(error); },
        });
      }
      retryLoad = () => { if (session === generation) startStream(); };
      startStream();
    } catch (error) { if (session === generation) onError(error); }
  });
  return {
    retryLoad() { retryLoad(); },
    previewBets(bets) { presence?.preview(bets); },
    watchLeaderboard,
    login: arcade.signIn,
    logout: arcade.signOutAll,
    async searchPlayers(query, offset = 0) {
      if (!currentUser || revision < 0 || !connected || !enabled) throw new Error('請先登入並保持連線。');
      const session = generation;
      const data = await execute({ action: 'findPlayers', args: { query, offset }, revision, requestId: crypto.randomUUID() }, () => false);
      if (session !== generation) throw new Error('帳號已變更。');
      return data;
    },
    async change(action, args = {}) {
      if (!currentUser || revision < 0) throw new Error('請先登入 Google 帳號。');
      if (!connected || !enabled) throw new Error('目前暫停遊戲，請稍後重試。');
      const session = generation, signature = JSON.stringify([action, args]);
      if (pendingRequest?.signature !== signature) pendingRequest = {
        signature, command: { action, args, revision, requestId: crypto.randomUUID() },
      };
      const request = pendingRequest;
      try {
        await cooldown.wait(() => {
          if (session !== generation || !currentUser) throw new Error('帳號狀態已變更，請重新操作。');
          if (!connected || !enabled) throw new Error('目前暫停遊戲，請稍後重試。');
        });
        const response = await confirmation.confirm(request.command, () => {
          if (session !== generation) throw new Error('帳號狀態已變更，請重新操作。');
          return execute(request.command);
        });
        if (session !== generation) throw new Error('帳號狀態已變更，請重新操作。');
        cooldown.reply(response);
        if (pendingRequest === request) pendingRequest = null;
        revision = Math.max(revision, response.revision);
        if (response.receiptRevision !== response.revision && !response.onlyIncomingGifts) {
          onState(response.state, response.revision);
          throw new Error('先前操作已完成，已同步最新餘額，請重新選擇操作。');
        }
        return response;
      } catch (error) {
        if (pendingRequest === request && error.code && !['internal', 'unavailable', 'resource-exhausted', 'aborted'].includes(error.code)) pendingRequest = null;
        throw error;
      }
    },
  };
}
