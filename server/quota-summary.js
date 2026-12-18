// Server-only allowlist. Library errors and incomplete collection stay unknown.
function readMaryQuotaSummary() {
  const unavailable = { schemaVersion: 1, status: 'unavailable', actualRemaining: null };
  try {
    const s = ArcadeUsage.getQuotaSummary();
    const ids = ['small-mary', 'golden-poker-5pk', 'golden-poker-7pk'];
    const nonnegative = n => Number.isSafeInteger(n) && n >= 0;
    const optional = n => n === null || nonnegative(n);
    if (s?.schemaVersion !== 1 || !['ok','partial','unavailable'].includes(s.status) ||
        !nonnegative(s.asOf) || s.quotaLimit !== 20000 || s.actualRemaining !== null ||
        s.windowMs !== 86400000 || s.bucketMs !== 60000 || typeof s.completeWindow !== 'boolean' ||
        !optional(s.recordedTotal) || !optional(s.referenceRemaining) || !optional(s.lastQuotaErrorAt) ||
        !Array.isArray(s.games) || s.games.length !== 3) return unavailable;
    const games = ids.map(gameId => {
      const g = s.games.find(row => row?.gameId === gameId);
      if (!g || !['ok','not-recorded','unavailable'].includes(g.status) ||
          !optional(g.recorded) || !optional(g.trackingSince) || !optional(g.lastRecordedAt) || !optional(g.lastQuotaErrorAt) ||
          (g.status === 'ok' ? g.recorded === null || g.trackingSince === null : g.recorded !== null)) throw Error('Invalid summary');
      return { gameId, status:g.status, recorded:g.recorded, trackingSince:g.trackingSince,
        lastRecordedAt:g.lastRecordedAt, lastQuotaErrorAt:g.lastQuotaErrorAt };
    });
    const complete = s.completeWindow && s.status === 'ok' && games.every(g => g.status === 'ok' && g.trackingSince <= Math.floor(s.asOf/60000)*60000-86400000);
    const known = games.filter(g => g.status === 'ok'), total = known.length ? known.reduce((n,g)=>n+g.recorded,0) : null;
    if (!optional(total) || total !== s.recordedTotal ||
        s.referenceRemaining !== (complete ? Math.max(0,20000-total) : null)) return unavailable;
    return { schemaVersion:1,status:s.status,asOf:s.asOf,quotaLimit:20000,actualRemaining:null,
      referenceRemaining:s.referenceRemaining,windowMs:86400000,bucketMs:60000,completeWindow:complete,
      recordedTotal:total,lastQuotaErrorAt:s.lastQuotaErrorAt,games };
  } catch { return unavailable; }
}
