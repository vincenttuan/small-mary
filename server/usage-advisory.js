// Advisory accounting only. No network, balance mutation, retry, or auth cache.
let maryUsageRequest = null;
let maryAggregateRecorded = false;
function beginMaryUsage() {
  maryAggregateRecorded = false;
  maryUsageRequest = { verified: false, subject: null, events: [] };
}
function recordMaryUsageAttempt(count) {
  if (!maryUsageRequest || !Number.isSafeInteger(count) || count <= 0) return;
  const at = Date.now(), events = maryUsageRequest.events, last = events[events.length - 1];
  if (last?.at === at) last.count += count;
  else events.push({ at, count });
}
function trustedMaryUsage(user) {
  if (!maryUsageRequest) return;
  maryUsageRequest.verified = true;
  maryUsageRequest.subject = typeof user.googleSubject === 'string' && user.googleSubject.length > 0 && user.googleSubject.length <= 256
    ? user.googleSubject : null;
}
function finishMaryUsage() {
  const request = maryUsageRequest; maryUsageRequest = null;
  if (!request) return null;
  const unavailable = { schemaVersion: 1, status: 'unavailable' };
  if (!request.events.length) return request.verified ? unavailable : null;
  try {
    if (typeof ArcadeUsage === 'undefined') return unavailable;
    const result = ArcadeUsage.recordUsage({ gameId: 'small-mary', googleSubject: request.verified ? request.subject : null,
      events: request.events, quotaExhausted: maryQuotaFailed === true });
    maryAggregateRecorded = result?.aggregateRecorded === true;
    if (!request.verified || !request.subject) return unavailable;
    if (result?.schemaVersion !== 1 || result.status !== 'ok' || result.windowMs !== 86400000 || result.limit !== 1000 ||
        !Number.isSafeInteger(result.count) || result.count < 0 || result.count > 1000 ||
        result.warning !== (result.count === 1000) || result.isLowerBound !== (result.count === 1000) ||
        !Number.isSafeInteger(result.asOf) || result.asOf < 0 ||
        (result.nextExpiryAt !== null && (!Number.isSafeInteger(result.nextExpiryAt) || result.nextExpiryAt <= result.asOf)) ||
        (result.warning ? result.warningClearsAt !== result.nextExpiryAt || result.nextExpiryAt === null : result.warningClearsAt !== null)) return unavailable;
    // Explicit response allowlist: never expose a subject, token, or library internals.
    return { schemaVersion: 1, status: 'ok', windowMs: 86400000, limit: 1000,
      count: result.count, isLowerBound: result.isLowerBound, warning: result.warning,
      asOf: result.asOf, nextExpiryAt: result.nextExpiryAt, warningClearsAt: result.warningClearsAt };
  } catch { return unavailable; }
}
