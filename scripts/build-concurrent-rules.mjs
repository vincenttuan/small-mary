// Build a separate candidate; deploying firebase.json still uses the live rules.
import {readFile,writeFile} from 'node:fs/promises';
const document=JSON.parse(await readFile(new URL('../firebase/database.rules.json',import.meta.url),'utf8'));
const role="auth != null && auth.uid === 'small-mary-backend-v1' && auth.token.server_write === true";
function guardedNodes(role,statusRoot){
  const account="newData.parent().parent().child('players').child($uid)";
  const eventAccount="newData.parent().parent().parent().child('players').child($uid)";
  const rev="newData.child('revision')",last="newData.child('engine/lastEvent')";
  const sameRoot="newData.parent().parent()";
  const currentGates=`data.child('moderation/suspended').val() !== true && (${last}.child('action').val() !== 'checkIn' || ${statusRoot}.child('serviceStatus/dailyCheckInEnabled').val() === true)`;
  const shape=['credits','bonus','reservedBet'].map(key=>`newData.child('game/${key}').isNumber() && newData.child('game/${key}').val() >= 0 && newData.child('game/${key}').val() % 1 === 0`).join(' && ');
  return {
    players:{$uid:{'.write':`${role} && newData.exists() && ${rev}.isNumber() && ${rev}.val() % 1 === 0 && ${rev}.val() >= 0 && ${rev}.val() <= 9007199254740991 && ((!data.exists() && ${rev}.val() === 0) || (data.exists() && ${rev}.val() === data.child('revision').val() + 1)) && (${statusRoot}.child('serviceStatus/gameEnabled').val() === true || (${statusRoot}.child('serviceStatus/developerTesting').val() === true && newData.child('monitorMeta/developer').val() === true)) && ${last}.child('revision').val() === ${rev}.val() && ${last}.child('requestId').isString() && ${sameRoot}.child('auditEvents').child($uid).child(${last}.child('requestId').val()).child('revision').val() === ${rev}.val() && ${sameRoot}.child('monitorPlayers').child($uid).child('revision').val() === ${rev}.val() && ${sameRoot}.child('leaderboard').child($uid).child('credits').val() === newData.child('game/credits').val()`,
      '.validate':`${currentGates} && newData.child('version').val() === 1 && newData.child('initialCredits').val() === 500 && newData.child('engine/version').val() === 2 && ${shape} && newData.child('game/credits').val() + newData.child('game/bonus').val() + newData.child('game/reservedBet').val() <= 9007199254740991`}},
    monitorPlayers:{$uid:{'.write':`${role} && newData.exists() && newData.child('revision').val() === ${account}.child('revision').val() && (!data.exists() || newData.child('revision').val() >= data.child('revision').val()) && newData.child('credits').val() === ${account}.child('game/credits').val() && newData.child('bonus').val() === ${account}.child('game/bonus').val()`}},
    leaderboard:{$uid:{'.write':`${role} && newData.exists() && newData.child('revision').val() === ${account}.child('revision').val() && (!data.exists() || newData.child('revision').val() >= data.child('revision').val()) && newData.child('credits').val() === ${account}.child('game/credits').val()`}},
    auditEvents:{$uid:{$request:{'.write':`${role} && !data.exists() && newData.exists() && newData.child('requestId').val() === $request && ${eventAccount}.child('engine/lastEvent/requestId').val() === $request && newData.child('revision').val() === ${eventAccount}.child('revision').val() && newData.child('after/credits').val() === ${eventAccount}.child('game/credits').val() && newData.child('after/bonus').val() === ${eventAccount}.child('game/bonus').val() && newData.child('after/reservedBet').val() === ${eventAccount}.child('game/reservedBet').val()`}}},
  };
}
const nodes=guardedNodes(role,'root');
for(const [name,tree] of Object.entries(nodes)){
  document.rules[name].$uid={...document.rules[name].$uid,...tree.$uid};
}
// Same guards in an isolated editor-only runtime namespace. Normal clients have
// no read/write access. The downgraded owner must also match this run's claim.
document.rules.backendChecks={'concurrency-v2':{$run:guardedNodes(
  `${role} && auth.token.diagnostic_run === $run`,"root.child('backendChecks/concurrency-v2').child($run)")}};
await writeFile(new URL('../firebase/database.concurrent.rules.json',import.meta.url),JSON.stringify(document,null,2)+'\n');
console.log('Built candidate rules; firebase.json / deployed rules unchanged');
