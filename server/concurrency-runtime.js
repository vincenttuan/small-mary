// Editor-only acceptance. HTTP's command allowlist cannot invoke this code.
function verifyConcurrentBackendRuntime() {
  const root='/backendChecks/concurrency-v2/'+Utilities.getUuid(), n=3;
  const check=(ok,label)=>{if(!ok)throw new Error('Atomic runtime failed: '+label);};
  const denied=r=>[401,403,412].includes(r.getResponseCode());
  const send=request=>{const {url,...options}=request;return maryFetch(url,options);};
  const plan=(uid,current,command,now)=>{
    const user={uid,email:'test@example.invalid',emailVerified:true,providerData:[{providerId:'google.com'}]};
    const record=applyCommand(current,command,user,{now}).record;
    const ranking=rankingEntry(user,record);
    return {['monitorPlayers/'+uid]:monitorProjection(record,ranking,record.engine.lastEvent,user),
      ['players/'+uid]:record,['leaderboard/'+uid]:ranking,
      ['auditEvents/'+uid+'/'+command.requestId]:record.engine.lastEvent};
  };
  let result;
  maryBudget=null;maryFetchCount=0;maryDiagnosticRoot=root;beginMaryStorage();
  try {
    const open={action:'open',args:{},requestId:'runtime-initial-account'};
    const players={};for(let i=0;i<n;i++)players['u'+i]=plan('u'+i,null,open,10000)['players/u'+i];
    maryDb('/','put',{players,serviceStatus:{gameEnabled:true}});
    const paths=Object.keys(players).map(uid=>'/players/'+uid);
    const records=Object.values(players);
    const cmds=paths.map((_,i)=>({action:'bet',args:{index:0},revision:0,requestId:'runtime-parallel-bet-'+i}));
    const writes=records.map((record,i)=>maryAtomicRequest(plan('u'+i,record,cmds[i],11000)));
    const writeStart=Date.now();
    const replies=maryFetchAll([...writes,writes[0]]);
    const parallelCommitMs=Date.now()-writeStart;
    check(replies.filter(denied).length===1,'one duplicate atomic write rejected');
    replies.filter(r=>!denied(r)).forEach(maryAtomicResponse);
    const staleRoot=maryDb('/'),saved=Object.values(staleRoot.value.players);
    check(saved.every(record=>record.game.credits===495&&record.revision===1),'all three accounts persisted once');
    saved.forEach((record,i)=>check(applyCommand(record,cmds[i],{uid:'u'+i},{now:12000}).duplicate,'durable replay '+i));
    // An old root batch cannot roll back a completed atomic score write.
    const clear0={action:'clear',args:{},revision:1,requestId:'runtime-clear-zero'};
    const cleared=plan('u0',saved[0],clear0,12000);
    maryAtomicResponse(send(maryAtomicRequest(cleared)));
    check(maryDb('/','put',staleRoot.value,staleRoot.etag).conflict,'late root denied');
    // All admin/editor canonical changes advance revision, fencing old games.
    const oldBet=maryAtomicRequest(plan('u0',cleared['players/u0'],{action:'bet',args:{index:0},revision:2,requestId:'runtime-old-bet-zero'},13000));
    const batch=maryDb('/');batch.value.players.u0.revision++;batch.value.players.u0.moderation={suspended:true};
    check(!maryDb('/','put',batch.value,batch.etag).conflict,'root CAS committed');
    check(denied(send(oldBet)),'late ordinary write denied');
    const authoritative=databaseReadMany(['/serviceStatus',paths[1]])[1];
    const clear={action:'clear',args:{},revision:1,requestId:'runtime-clear-account'};
    maryCommitUpdates(plan('u1',authoritative,clear,12000));
    const final=maryDb('/').value;
    check(final.players.u1.game.credits===500,'real storage adapter commit');
    check(final.monitorPlayers.u1.revision===2,'same-commit projection');
    check(denied(send(maryAtomicRequest(plan('u1',final.players.u1,{action:'checkIn',args:{},revision:2,requestId:'runtime-disabled-daily'},13000)))),'disabled daily denied at commit');
    const suspended={...final.players.u0,moderation:{suspended:false}};
    check(denied(send(maryAtomicRequest(plan('u0',suspended,{action:'bet',args:{index:0},revision:3,requestId:'runtime-suspended-bet'},13000)))),'suspension denied at commit');
    check(denied(send(writes[1])),'late account and projection denied together');
    check(denied(send(maryAtomicRequest({'serviceStatus/gameEnabled':false}))),'scoped writer cannot change service controls');
    result={passed:true,schema:2,syntheticOnly:true,at:Date.now(),root,players:n,
      parallelCommitMs,checks:['parallel-accounts','duplicate-atomic','durable-replay','root-revision-fence','storage-adapter','atomic-projections','restricted-owner','daily-commit-gate','suspension-commit-gate']};
  } finally {maryDiagnosticRoot='';beginMaryStorage();}
  maryDb('/backendChecks/concurrencyLatest','put',result);
  PropertiesService.getScriptProperties().setProperty('CONCURRENCY_RUNTIME',JSON.stringify(result));
  console.log(JSON.stringify(result));
}

function beginConcurrencyMaintenance() {
  const properties=PropertiesService.getScriptProperties();
  const verified=JSON.parse(properties.getProperty('CONCURRENCY_RUNTIME')||'null');
  if(!verified?.passed||verified.schema!==2||!verified.checks?.includes('daily-commit-gate')||Date.now()-verified.at>86400000)throw new Error('先完成新的雲端隔離驗收。');
  const previous=JSON.parse(properties.getProperty('CAS_MAINTENANCE')||'null');
  const snapshot=maryDb('/serviceStatus'),status=snapshot.value;
  if(previous&&status?.concurrencyMaintenance===previous.id){console.log(JSON.stringify({maintenance:true,resumeAfter:previous.resumeAfter}));return;}
  if(previous)throw new Error('已有未結束的升級紀錄，請先查核。');
  const backup={id:Utilities.getUuid(),gameEnabled:status?.gameEnabled,developerTesting:status?.developerTesting,
    message:status?.message||'',startedAt:Date.now(),resumeAfter:Date.now()+480000};
  properties.setProperty('CAS_MAINTENANCE',JSON.stringify(backup));
  const next={...status,gameEnabled:false,developerTesting:false,concurrencyMaintenance:backup.id,
    message:'多人連線效能升級中，暫停操作約 8 分鐘；現有分數與牌局保留。'};
  if(maryDb('/serviceStatus','put',next,snapshot.etag).conflict)throw new Error('服務狀態已更新，尚未進入維護，請查核。');
  console.log(JSON.stringify({maintenance:true,startedAt:backup.startedAt,resumeAfter:backup.resumeAfter}));
}

function finishConcurrencyMaintenance() {
  const properties=PropertiesService.getScriptProperties(),backup=JSON.parse(properties.getProperty('CAS_MAINTENANCE')||'null');
  if(!backup||Date.now()<backup.resumeAfter)throw new Error('尚未完成舊版執行排空，維護繼續。');
  const snapshot=maryDb('/serviceStatus'),status=snapshot.value;
  if(status?.concurrencyMaintenance!==backup.id||status.gameEnabled!==false||status.developerTesting!==false)throw new Error('維護狀態不一致，請查核。');
  if(!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(status.apiUrl||''))throw new Error('正式入口錯誤。');
  const deployed=JSON.parse(maryFetch(status.apiUrl).getContentText());
  if(deployed.storage!=='atomic-rules-v2'||deployed.version!==3)throw new Error('正式版本仍不是安全並行版。');
  const next={...status,gameEnabled:backup.gameEnabled===true,developerTesting:backup.developerTesting===true,
    message:backup.message,backendStorageVersion:2};delete next.concurrencyMaintenance;
  if(maryDb('/serviceStatus','put',next,snapshot.etag).conflict)throw new Error('恢復時狀態已變更，請重試。');
  properties.setProperty('CAS_MAINTENANCE_COMPLETED',JSON.stringify({...backup,completedAt:Date.now()}));
  properties.deleteProperty('CAS_MAINTENANCE');
  console.log(JSON.stringify({restored:true,gameEnabled:next.gameEnabled,developerTesting:next.developerTesting,backendStorageVersion:2}));
}

// One-shot editor-only availability check. Exactly one GET, no database writes,
// no loops, no quota/reset assumptions and no game/runtime acceptance marker.
function checkUrlFetchAvailability() {
  const started=Date.now();
  const response=UrlFetchApp.fetch(DATABASE_URL+'/serviceStatus.json',{method:'get',muteHttpExceptions:true,
    headers:{Authorization:'Bearer '+ScriptApp.getOAuthToken()}});
  const result={available:response.getResponseCode()===200,status:response.getResponseCode(),urlFetchCalls:1,at:Date.now(),elapsedMs:Date.now()-started};
  console.log(JSON.stringify(result));return result;
}
