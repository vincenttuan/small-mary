// Each game keeps its own Firebase identity, database and listener lifecycle.
// Authorization is also enforced by that project's database rules and backend.
export function createMonitorConnections({ entries, authSdk, dbSdk, isDeveloper, onChange }) {
  const states = new Map(), authStops = [];
  function emit(state, reason) { onChange(state, reason); }
  function clear(state) {
    state.epoch++;
    state.stops.splice(0).forEach(stop => stop());
    Object.assign(state, { user: null, ready: false, connected: false, error: '', status: null,
      players: Object.create(null), presence: Object.create(null), alerts: Object.create(null), updatedAt: 0 });
  }
  for (const entry of entries) {
    const state = { ...entry, db: dbSdk.getDatabase(entry.app), epoch: 0, stops: [], offset: 0, checked: false };
    clear(state); states.set(entry.id, state);
    authStops.push(authSdk.onAuthStateChanged(entry.auth, user => {
      clear(state); state.checked = true; state.signedIn = !!user;
      if (!isDeveloper(user)) { emit(state, 'session'); return; }
      state.user = user; const epoch = state.epoch;
      const valid = () => state.epoch === epoch && state.user === user;
      emit(state, 'session');
      const failed = () => {
        if (!valid()) return;
        clear(state); state.error = '監控權限或資料尚未就緒，請重新連線確認。';
        emit(state, 'denied');
      };
      const watch = (path, callback) => state.stops.push(dbSdk.onValue(dbSdk.ref(state.db, path), snap => {
        if (valid()) callback(snap.val());
      }, failed));
      watch('.info/connected', value => { state.connected = value === true; emit(state, 'connection'); });
      watch('.info/serverTimeOffset', value => { state.offset = Number(value) || 0; });
      watch('serviceStatus', value => { state.status = value || {}; emit(state, 'status'); });
      for (const [path, key] of [['monitorPlayers', 'players'], ['presence', 'presence'], ['monitorAlerts', 'alerts']]) {
        const ref = dbSdk.ref(state.db, path);
        const update = (snap, removed = false) => {
          if (!valid()) return;
          const previous = state[key][snap.key], next = removed ? null : snap.val();
          if (next === null) delete state[key][snap.key]; else state[key][snap.key] = next;
          state.updatedAt = Date.now() + state.offset;
          emit(state, { collection: key, uid: snap.key, previous, next });
        };
        state.stops.push(dbSdk.onChildAdded(ref, snap => update(snap), failed),
          dbSdk.onChildChanged(ref, snap => update(snap), failed),
          dbSdk.onChildRemoved(ref, snap => update(snap, true), failed));
      }
      // A bounded summary root contains no private decks or future outcomes.
      // One initial read distinguishes an empty database from a denied query.
      dbSdk.get(dbSdk.ref(state.db, 'monitorPlayers')).then(() => {
        if (valid()) { state.ready = true; emit(state, 'ready'); }
      }, failed);
    }));
  }
  return { states, close() { authStops.forEach(stop => stop()); states.forEach(clear); } };
}

export function monitorCapabilities(gameId, status) {
  if (gameId === 'small-mary') return { grants: true, moderation: true, transfers: true };
  return { grants: status?.monitorCapabilities?.grants === true,
    moderation: status?.monitorCapabilities?.moderation === true,
    transfers: status?.monitorCapabilities?.transfers === true };
}

export function pendingAdminKey(gameId, uid) { return `${gameId}:admin-pending:${uid}`; }
