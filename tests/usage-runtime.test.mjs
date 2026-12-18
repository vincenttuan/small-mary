import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const source = await readFile(new URL('../server/usage-runtime.js', import.meta.url), 'utf8');
test('quota diagnostic is once-only synthetic aggregation with no network or player paths',()=>{
  let calls=0;const context=vm.createContext({console:{log(){}},ArcadeUsage:{recordDiagnosticQuota:input=>{
    calls++;assert.equal(input.runId,'synthetic-quota');assert.equal(input.gameId,'small-mary');assert.equal(input.events[0].count,600);
    return {status:'partial',recordedTotal:600,actualRemaining:null,referenceRemaining:null};
  }}});
  vm.runInContext(source.replace(/MARY_QUOTA_DIAGNOSTIC_RUN_ID = '[^']*'/,"MARY_QUOTA_DIAGNOSTIC_RUN_ID = ''"),context);assert.throws(()=>context.verifyQuotaMonitorLibraryRuntime(),/run ID/);assert.equal(calls,0);
  const ready=vm.createContext({...context});vm.runInContext(source.replace(/MARY_QUOTA_DIAGNOSTIC_RUN_ID = '[^']*'/,"MARY_QUOTA_DIAGNOSTIC_RUN_ID = 'synthetic-quota'"),ready);
  assert.equal(ready.verifyQuotaMonitorLibraryRuntime().urlFetchCalls,0);assert.equal(calls,1);
});
test('usage diagnostic is editor-only, requires coordinated ID, and makes one synthetic Library call without network', () => {
  let reports=0;
  const ctx = vm.createContext({console:{log(){}}, ArcadeUsage:{recordDiagnosticUsage(input){
    reports++; assert.equal(input.gameId,'small-mary'); assert.equal(input.runId,'synthetic-run');
    assert.equal(input.events[0].count,600); assert.ok(input.events[0].at>0);
    return {schemaVersion:1,status:'ok',count:600,warning:false};
  }}});
  vm.runInContext(source.replace(/RUN_ID = '[^']*'/, "RUN_ID = ''"),ctx);
  assert.throws(()=>ctx.verifyUsageLibraryRuntime(),/run ID/);assert.equal(reports,0);
  const ready=vm.createContext({...ctx});
  vm.runInContext(source.replace(/RUN_ID = '[^']*'/, "RUN_ID = 'synthetic-run'"),ready);
  assert.equal(ready.verifyUsageLibraryRuntime().urlFetchCalls,0);assert.equal(reports,1);
  ready.ArcadeUsage.recordDiagnosticUsage=()=>{reports++;return {status:'unavailable'};};
  assert.throws(()=>ready.verifyUsageLibraryRuntime(),/stop without retrying/);assert.equal(reports,2);
});
