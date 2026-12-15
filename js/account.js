import { firebaseConfig } from './firebase-config.js?v=retro21';
import { openAccount, readAccount, changeAccount, refillDeveloperAccount, isDeveloper } from './account-state.js?v=retro27';

export async function connectAccount({ onSession, onState, onConnection, onError }) {
  const sdk = 'https://www.gstatic.com/firebasejs/13.5.0/';
  const [appSdk, authSdk, dbSdk] = await Promise.all(
    ['firebase-app.js', 'firebase-auth.js', 'firebase-database.js'].map(file => import(sdk + file)));
  const app = appSdk.initializeApp(firebaseConfig, 'small-mary');
  const auth = authSdk.getAuth(app), db = dbSdk.getDatabase(app);
  await authSdk.setPersistence(auth, authSdk.browserLocalPersistence);
  let currentUser = null, accountRef = null, stopWatching = null, generation = 0;
  let connected = false;
  dbSdk.onValue(dbSdk.ref(db, '.info/connected'), snapshot => {
    connected = snapshot.val() === true;
    onConnection(connected);
  });
  authSdk.onAuthStateChanged(auth, async user => {
    const session = ++generation;
    stopWatching?.(); stopWatching = null; accountRef = null; currentUser = null;
    onSession(null, !!user);
    if (!user) return;
    try {
      if (!user.providerData.some(provider => provider.providerId === 'google.com')) {
        throw new Error('請使用 Google 帳號登入。');
      }
      const target = dbSdk.ref(db, `players/${user.uid}`);
      const opened = await dbSdk.runTransaction(target, current => {
        if (current !== null) { readAccount(current); return refillDeveloperAccount(current, user); }
        return openAccount(null);
      }, { applyLocally: false });
      if (session !== generation) return;
      // An aborted initializer means the account already existed; the returned
      // snapshot is authoritative and must never be replaced with local saves.
      readAccount(opened.snapshot.val());
      accountRef = target; currentUser = user;
      onSession({ uid: user.uid, name: user.displayName || user.email || '玩家', developer: isDeveloper(user) }, false);
      onState(readAccount(opened.snapshot.val()), opened.snapshot.val().revision);
      stopWatching = dbSdk.onValue(target, snapshot => {
        if (session !== generation) return;
        try { onState(readAccount(snapshot.val()), snapshot.val().revision); }
        catch (error) { accountRef = null; onError(error); }
      }, error => { accountRef = null; onError(error); });
    } catch (error) { if (session === generation) onError(error); }
  });
  return {
    login() {
      const provider = new authSdk.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      return authSdk.signInWithPopup(auth, provider);
    },
    logout: () => authSdk.signOut(auth),
    async change(operation) {
      if (!currentUser || !accountRef) throw new Error('請先登入 Google 帳號。');
      if (!connected) throw new Error('目前離線，請恢復網路後再操作。');
      const session = generation;
      let result;
      const committed = await dbSdk.runTransaction(accountRef, record => {
        if (session !== generation) return;
        const changed = changeAccount(record, operation);
        result = changed.result;
        return changed.record;
      }, { applyLocally: false });
      if (!committed.committed || session !== generation) throw new Error('帳號狀態已變更，請重新操作。');
      let snapshot = committed.snapshot;
      if (refillDeveloperAccount(snapshot.val(), currentUser)) {
        // A separate transaction validates the already exhausted account. A
        // competing tab that refills first makes this transaction a no-op.
        try {
          const refilled = await dbSdk.runTransaction(accountRef, record => {
            if (session !== generation) return;
            return refillDeveloperAccount(record, currentUser);
          }, { applyLocally: false });
          if (session !== generation) throw new Error('帳號狀態已變更。');
          snapshot = refilled.snapshot;
        } catch (error) {
          // The game action is already committed; never replay it on refill failure.
          onError(new Error(`遊戲已儲存，開發者補分暫未完成，請重新登入重試。${error.message || ''}`));
        }
      }
      if (session !== generation) throw new Error('帳號狀態已變更，請重新操作。');
      return { state: readAccount(snapshot.val()), revision: snapshot.val().revision, result };
    },
  };
}
