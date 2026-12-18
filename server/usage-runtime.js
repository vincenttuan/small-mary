// Editor-only, synthetic Library integration. Set the coordinated run ID once.
// Never invoked by doPost, never counted as player activity, never retried.
const MARY_USAGE_DIAGNOSTIC_RUN_ID = 'usage-integration-20261218-1750-v1';
const MARY_QUOTA_DIAGNOSTIC_RUN_ID = 'quota-monitor-20261218-1822-v3';
function verifyQuotaMonitorLibraryRuntime() {
  const runId=MARY_QUOTA_DIAGNOSTIC_RUN_ID;
  if(!/^[A-Za-z0-9_-]{1,128}$/.test(runId))throw new Error('Set the coordinated quota diagnostic run ID first');
  const summary=ArcadeUsage.recordDiagnosticQuota({runId,gameId:'small-mary',events:[{at:Date.now(),count:600}]});
  if(summary?.status!=='partial'||summary.recordedTotal!==600||summary.actualRemaining!==null||summary.referenceRemaining!==null)
    throw new Error('Quota diagnostic mismatch; stop without retrying');
  const result={verified:true,status:summary.status,recordedTotal:summary.recordedTotal,actualRemaining:null,referenceRemaining:null,
    urlFetchCalls:0,playerDataModified:false};
  console.log(JSON.stringify(result));return result;
}
function verifyUsageLibraryRuntime() {
  const runId = MARY_USAGE_DIAGNOSTIC_RUN_ID;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(runId)) throw new Error('Set the coordinated diagnostic run ID first');
  if (typeof ArcadeUsage === 'undefined') throw new Error('Pinned ArcadeUsage library is required');
  const usage = ArcadeUsage.recordDiagnosticUsage({ gameId: 'small-mary', runId,
    events: [{ at: Date.now(), count: 600 }] });
  if (usage?.status !== 'ok' || usage.schemaVersion !== 1 || usage.count !== 600 || usage.warning !== false)
    throw new Error('Diagnostic result mismatch; stop without retrying');
  const result = { verified: true, gameId: 'small-mary', count: usage.count, warning: usage.warning,
    urlFetchCalls: 0, playerDataModified: false };
  console.log(JSON.stringify(result));
  return result;
}
