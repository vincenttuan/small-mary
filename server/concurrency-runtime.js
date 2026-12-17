// Editor-only acceptance. HTTP's command allowlist cannot invoke this code.
function verifyConcurrentBackendRuntime() {
  const root='/backendChecks/concurrency-'+Utilities.getUuid(), n=10;
  const check=(ok,label)=>{if(!ok)throw new Error('CAS runtime failed: '+label);};
  let result;
  maryBudget=null;maryFetchCount=0;maryDiagnosticRoot=root;beginMaryStorage();
  try {
    const user={uid:'synthetic',email:'test@example.invalid',emailVerified:true,providerData:[{providerId:'google.com'}]};
    const initial=applyCommand(null,{action:'open',args:{},requestId:'runtime-initial-account'},user,{now:10000}).record;
    const players={};for(let i=0;i<n;i++)players['u'+i]=initial;
    maryDb('/','put',{players,serviceStatus:{gameEnabled:true}});
    const paths=Object.keys(players).map(uid=>'/players/'+uid);
    const sequentialStart=Date.now();paths.forEach(path=>maryDb(path));const sequentialMs=Date.now()-sequentialStart;
    const parallelStart=Date.now();const records=databaseReadMany(paths);const parallelMs=Date.now()-parallelStart;
    const cmds=paths.map((_,i)=>({action:'bet',args:{index:0},revision:0,requestId:'runtime-parallel-bet-'+i}));
    const writes=records.map((record,i)=>{
      const applied=applyCommand(record,cmds[i],user,{now:11000});
      return maryRequest(paths[i],'put',applied.record,maryAccountTags[paths[i]]);
    });
    // Ten distinct users, plus a same-account duplicate racing with the first.
    const writeStart=Date.now();
    const replies=UrlFetchApp.fetchAll([...writes,writes[0]]).map(maryResponse);
    const parallelCommitMs=Date.now()-writeStart;
    check(replies.filter(r=>r.conflict).length===1,'exactly one duplicate CAS rejected');
    const saved=databaseReadMany(paths);
    check(saved.every(record=>record.game.credits===495&&record.revision===1),'all ten accounts persisted once');
    saved.forEach((record,i)=>check(applyCommand(record,cmds[i],user,{now:12000}).duplicate,'durable replay '+i));
    // A late ancestor write and a late child write must fence each other.
    const staleRoot=maryDb('/'),oldChild=maryDb(paths[0]);
    const updated={...oldChild.value,probe:1};
    check(!maryDb(paths[0],'put',updated,oldChild.etag).conflict,'child CAS committed');
    check(maryDb('/','put',staleRoot.value,staleRoot.etag).conflict,'late root denied');
    const root2=maryDb('/'),child2=maryDb(paths[0]);root2.value.players.u0.probe=2;
    check(!maryDb('/','put',root2.value,root2.etag).conflict,'root CAS committed');
    check(maryDb(paths[0],'put',child2.value,child2.etag).conflict,'late child denied');
    const authoritative=databaseReadMany(['/serviceStatus',paths[1]])[1];
    const clear={action:'clear',args:{},revision:1,requestId:'runtime-clear-account'};
    const applied=applyCommand(authoritative,clear,user,{now:12000});
    const projection=monitorProjection(applied.record,rankingEntry(user,applied.record),applied.record.engine.lastEvent,user);
    maryCommitUpdates({[paths[1].slice(1)]:applied.record,'monitorPlayers/u1':projection,
      'leaderboard/u1':rankingEntry(user,applied.record),'auditEvents/u1/runtime-clear-account':applied.record.engine.lastEvent});
    check(maryDb(paths[1]).value.game.credits===500,'real storage adapter commit');
    const oldProjection=maryDb('/monitorPlayers/u1');
    maryPublishProjections({'monitorPlayers/u1':{...projection,revision:3}});
    check(maryDb('/monitorPlayers/u1','put',oldProjection.value,oldProjection.etag).conflict,'late projection denied');
    result={passed:true,schema:1,syntheticOnly:true,at:Date.now(),root,players:n,
      sequentialMs,parallelMs,parallelCommitMs,checks:['parallel-accounts','duplicate-cas','durable-replay','root-child-fence','storage-adapter','projection-fence']};
  } finally {maryDiagnosticRoot='';beginMaryStorage();}
  maryDb('/backendChecks/concurrencyLatest','put',result);
  PropertiesService.getScriptProperties().setProperty('CONCURRENCY_RUNTIME',JSON.stringify(result));
  console.log(JSON.stringify(result));
}

function beginConcurrencyMaintenance() {
  const properties=PropertiesService.getScriptProperties();
  const verified=JSON.parse(properties.getProperty('CONCURRENCY_RUNTIME')||'null');
  if(!verified?.passed||verified.schema!==1||Date.now()-verified.at>86400000)throw new Error('先完成新的雲端隔離驗收。');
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
  const deployed=JSON.parse(UrlFetchApp.fetch(status.apiUrl).getContentText());
  if(deployed.storage!=='account-cas-v1'||deployed.version!==3)throw new Error('正式版本仍不是安全並行版。');
  const next={...status,gameEnabled:backup.gameEnabled===true,developerTesting:backup.developerTesting===true,
    message:backup.message,backendStorageVersion:1};delete next.concurrencyMaintenance;
  if(maryDb('/serviceStatus','put',next,snapshot.etag).conflict)throw new Error('恢復時狀態已變更，請重試。');
  properties.setProperty('CAS_MAINTENANCE_COMPLETED',JSON.stringify({...backup,completedAt:Date.now()}));
  properties.deleteProperty('CAS_MAINTENANCE');
  console.log(JSON.stringify({restored:true,gameEnabled:next.gameEnabled,developerTesting:next.developerTesting,backendStorageVersion:1}));
}
