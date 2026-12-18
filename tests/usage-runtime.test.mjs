import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const source = await readFile(new URL('../server/usage-runtime.js', import.meta.url), 'utf8');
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
