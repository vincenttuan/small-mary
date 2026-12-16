import { firebaseConfig } from './firebase-config.js?v=f2d3bb143e197dd9';
import { readAccount, isDeveloper } from './account-state.js?v=f2d3bb143e197dd9';
import { rankLeaderboard } from './leaderboard.js?v=f2d3bb143e197dd9';
import { needsAccountOpen } from './account-loading.js?v=f2d3bb143e197dd9';
import { createCooldownGate } from './cooldown-gate.js?v=f2d3bb143e197dd9';
import { createCommandConfirmation } from './command-confirmation.js?v=f2d3bb143e197dd9';
import { createPresence } from './presence.js?v=f2d3bb143e197dd9';

export async function connectAccount({ onSession, onState, onConnection, onError, onLeaderboard = () => {}, onLeaderboardPresence = () => {}, onRewards = () => {}, onDaily = () => {}, onGifts = () => {}, onClock = () => {}, onService = () => {} }) {
  const sdk = 'https://www.gstatic.com/firebasejs/13.5.0/';
  const [appSdk, authSdk, dbSdk] = await Promise.all(
    ['firebase-app.js', 'firebase-auth.js', 'firebase-database.js'].map(file => import(sdk + file)));
  const app = appSdk.initializeApp(firebaseConfig, 'small-mary');
  const auth = authSdk.getAuth(app), db = dbSdk.getDatabase(app);
  await authSdk.setPersistence(auth, authSdk.browserLocalPersistence);
  let currentUser = null, generation = 0, revision = -1, pendingRequest = null;
  let stopWatching, stopLeaderboard, connected = false, enabled = false, endpoint = '';
  let serviceStatus = null;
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
  function updateService(status) {
    serviceStatus = status;
    enabled = !moderation?.suspended && (status?.gameEnabled === true || (status?.developerTesting === true && isDeveloper(currentUser)));
    endpoint = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(status?.apiUrl || '') ? status.apiUrl : '';
    const notice = document.getElementById('maintenance-notice');
    notice.hidden = status?.gameEnabled === true && !moderation?.suspended;
    if (!notice.hidden) notice.textContent = moderation?.suspended ? '帳號已暫停：' + moderation.reason : enabled ? '維護測試中：目前僅開放開發者帳號，其他玩家仍暫停。' : status?.message || '安全升級中，已暫停遊戲，現有存檔保留。';
    onConnection(connected && enabled);
    onService(status);
  }
  dbSdk.onValue(dbSdk.ref(db, '.info/connected'), snapshot => {
    connected = snapshot.val() === true; onConnection(connected && enabled);
    if (!connected) onLeaderboardPresence(null);
    else if (leaderboardRequested && currentUser && revision >= 0) watchLeaderboard(true);
  });
  dbSdk.onValue(dbSdk.ref(db, 'serviceStatus'), snapshot => {
    updateService(snapshot.val());
  });
  async function execute(command, shouldRetry = () => true) {
    const player = currentUser, session = generation;
    if (!player || !endpoint) throw new Error('免費安全後端尚未完成部署，存檔已保留。');
    // A transport retry reuses the exact request ID and expected revision.
    for (let attempt = 0; ; attempt++) {
      try {
        const idToken = await player.getIdToken();
        if (session !== generation) throw new Error('帳號狀態已變更。');
        const response = await fetch(endpoint, { method: 'POST', credentials: 'omit',
          headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
          body: JSON.stringify({ idToken, command }), signal: AbortSignal.timeout(45000) });
        if (!response.ok) throw new Error('後端回覆失敗。');
        const payload = await response.json();
        if (!payload.ok) {
          const error = new Error(payload.error?.message || '操作未完成。');
          error.code = payload.error?.code || 'internal'; throw error;
        }
        return payload.data;
      }
      catch (error) {
        if (!shouldRetry() || attempt || (error.code && !['internal', 'unavailable', 'resource-exhausted'].includes(error.code))) throw error;
      }
    }
  }
  authSdk.onAuthStateChanged(auth, async user => {
    const session = ++generation;
    presence?.close(); presence = null; moderation = null;
    ++leaderboardGeneration; stopLeaderboardPresence?.(); stopLeaderboardPresence = null; onLeaderboardPresence(null);
    stopWatching?.(); stopLeaderboard?.(); currentUser = null; revision = -1; pendingRequest = null;
    cooldown.reset(); confirmation.reset();
    updateService(serviceStatus);
    onSession(null, !!user);
    if (!user) return;
    try {
      if (!user.emailVerified || !user.providerData.some(provider => provider.providerId === 'google.com')) throw new Error('請使用已驗證的 Google 帳號登入。');
      currentUser = user;
      onSession({ uid: user.uid, name: user.displayName || '玩家', photoURL: user.photoURL || '', developer: isDeveloper(user) }, false);
      const [statusSnapshot, savedSnapshot] = await Promise.all([
        dbSdk.get(dbSdk.ref(db, 'serviceStatus')),
        dbSdk.get(dbSdk.ref(db, `players/${user.uid}`)),
      ]);
      const status = statusSnapshot.val(), saved = savedSnapshot.val();
      if (session !== generation) return;
      moderation = saved?.moderation || null;
      updateService(status);
      if (!enabled && !moderation?.suspended) throw new Error(status?.message || '安全升級中，存檔已保留。');
      cooldown.observe(saved);
      const opened = !moderation?.suspended && needsAccountOpen(saved, user)
        ? await execute({ action: 'open', args: {}, requestId: crypto.randomUUID() })
        : { state: readAccount(saved), revision: saved.revision };
      if (session !== generation) return;
      cooldown.reply(opened);
      onRewards(saved?.rewards);
      onDaily(saved?.dailyCheckIn);
      onGifts(saved?.giftReceipts);
      revision = opened.revision; onState(opened.state, revision);
      stopWatching = dbSdk.onValue(dbSdk.ref(db, `players/${user.uid}`), snapshot => {
        if (session !== generation) return;
        try {
          const record = snapshot.val(); revision = Math.max(revision, record.revision);
          moderation = record.moderation || null; updateService(serviceStatus);
          cooldown.observe(record);
          confirmation.observe(record);
          onRewards(record.rewards);
          onDaily(record.dailyCheckIn);
          onGifts(record.giftReceipts);
          onState(readAccount(record), record.revision);
        } catch (error) { onError(error); }
      }, error => { if (session === generation) onError(error); });
      watchLeaderboard(leaderboardRequested);
      if (status?.monitorEnabled) presence = createPresence(dbSdk, db, user.uid);
    } catch (error) { if (session === generation) onError(error); }
  });
  return {
    previewBets(bets) { presence?.preview(bets); },
    watchLeaderboard,
    login() {
      const provider = new authSdk.GoogleAuthProvider(); provider.setCustomParameters({ prompt: 'select_account' });
      return authSdk.signInWithPopup(auth, provider);
    },
    logout: () => authSdk.signOut(auth),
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
      let completed = false;
      try {
        await cooldown.wait(() => {
          if (session !== generation || !currentUser) throw new Error('帳號狀態已變更，請重新操作。');
          if (!connected || !enabled) throw new Error('目前暫停遊戲，請稍後重試。');
        });
        const response = await confirmation.confirm(request.command, () => {
          if (session !== generation) throw new Error('帳號狀態已變更，請重新操作。');
          return execute(request.command, () => !completed);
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
        if (pendingRequest === request && error.code && !['internal', 'unavailable', 'resource-exhausted'].includes(error.code)) pendingRequest = null;
        throw error;
      } finally { completed = true; }
    },
  };
}
