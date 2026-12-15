// Scheduling only, never authorization: the backend still validates its own
// clock, revision, balance and request ID. Keep this wait off the UI lock.
export function createCooldownGate({ wallNow = Date.now, now = () => performance.now(),
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), margin = 100 } = {}) {
  let offset = 0, knownRevision = -1, responseRevision = -1, readyAt = 0, fallbackAt = 0;
  function remaining() {
    return Math.max(0, knownRevision >= responseRevision && knownRevision >= 0
      ? readyAt - (wallNow() + offset) + margin : fallbackAt - now());
  }
  return {
    clockOffset(value) { if (Number.isFinite(value)) offset = value; },
    reset() { knownRevision = responseRevision = -1; readyAt = fallbackAt = 0; },
    observe(record) {
      if (!Number.isSafeInteger(record?.revision) || record.revision < knownRevision ||
          !Number.isSafeInteger(record.engine?.lockedUntil) || record.engine.lockedUntil < 0) return;
      knownRevision = record.revision;
      const lastAction = Number.isSafeInteger(record.engine.lastActionAt) ? record.engine.lastActionAt : 0;
      readyAt = Math.max(record.engine.lockedUntil, lastAction + 100);
    },
    reply(response) {
      if (!Number.isSafeInteger(response.revision) || response.revision < responseRevision) return;
      responseRevision = response.revision;
      fallbackAt = now() + Math.max(0, Number.isFinite(response.readyInMs) ? response.readyInMs : 0);
    },
    remaining,
    async wait(assertCurrent = () => {}) {
      for (;;) {
        assertCurrent();
        const delay = remaining();
        if (delay <= 0) return;
        // Re-evaluate when the Firebase snapshot/clock arrives; do not restart
        // an old relative countdown after a delayed HTTP response.
        await sleep(Math.min(delay, 250));
      }
    },
  };
}
