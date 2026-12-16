// Best-effort, untrusted UI telemetry; never used to calculate points.
export function createPresence(dbSdk, db, uid) {
  let stopped = false, target = null, timer, disconnect, lastWrite = 0, signature = '', inFlight = false;
  let bets = '0,0,0,0,0,0,0,0';
  const session = crypto.randomUUID();
  function queue() {
    if (stopped || !target || timer) return;
    timer = setTimeout(publish, Math.max(0, 1600 - (Date.now() - lastWrite)));
  }
  async function publish() {
    timer = null;
    if (stopped || !target || inFlight) return;
    const visibility = document.hidden ? 'hidden' : 'visible', next = bets + visibility;
    if (signature === next) return;
    inFlight = true; lastWrite = Date.now();
    const destination = target;
    try {
      await dbSdk.set(destination, { session, bets, visibility, at: dbSdk.serverTimestamp() });
      if (stopped) await dbSdk.remove(destination); else signature = next;
    } catch { /* Telemetry failure cannot delay or block gameplay. */ }
    finally { inFlight = false; if (bets + (document.hidden ? 'hidden' : 'visible') !== next) queue(); }
  }
  const stop = dbSdk.onValue(dbSdk.ref(db, '.info/connected'), async snap => {
    if (!snap.val() || stopped) { signature = ''; return; }
    try {
      const slots = (await dbSdk.get(dbSdk.ref(db, 'presence/' + uid))).val() || {};
      if (stopped) return;
      const candidates = Array.from({length:8}, (_,i)=>String(i)).filter(k => !slots[k] || slots[k].session === session);
      // Atomic reservation prevents two simultaneous tabs taking the same slot.
      let claimed = false;
      for (const slot of candidates) {
        const candidate = dbSdk.ref(db, `presence/${uid}/${slot}`);
        const value = { session, bets, visibility: document.hidden ? 'hidden' : 'visible', at: dbSdk.serverTimestamp() };
        const result = await dbSdk.runTransaction(candidate, old => old && old.session !== session ? undefined : value, {applyLocally:false});
        if (result.committed) { target=candidate; signature=value.bets+value.visibility; lastWrite=Date.now(); claimed=true; break; }
      }
      if (!claimed) return;
      if (stopped) { await dbSdk.remove(target); return; }
      disconnect = dbSdk.onDisconnect(target);
      await disconnect.remove();
      if (!stopped) queue();
    } catch { /* Old rules or connection loss: game remains fully usable. */ }
  });
  document.addEventListener('visibilitychange', queue);
  return {
    preview(value) { if (Array.isArray(value) && value.length === 8 && value.every(n => Number.isInteger(n) && n >= 0 && n <= 99)) { bets = value.join(','); queue(); } },
    close() { stopped = true; clearTimeout(timer); stop(); document.removeEventListener('visibilitychange', queue); if (target) dbSdk.remove(target).catch(()=>{}); disconnect?.cancel().catch(()=>{}); },
  };
}
