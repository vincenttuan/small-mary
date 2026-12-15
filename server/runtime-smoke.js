// Editor-only smoke test. Never touches players, leaderboard or auditEvents.
// Uses synthetic records under an administrator-only diagnostic path.
function verifyBackendRuntime() {
  const root = 'backendChecks/runtime-' + Utilities.getUuid();
  const user = { uid: 'synthetic-runtime-check', email: 'synthetic@example.invalid', emailVerified: true, providerData: [{ providerId: 'google.com' }] };
  let record = null, now = 10000, sequence = 0;
  const check = (condition, label) => { if (!condition) throw new Error('Runtime check failed: ' + label); };
  function act(action, args = {}, draw = 0) {
    now += 110;
    const command = { action, args, requestId: 'runtime_request_' + String(++sequence).padStart(16, '0') };
    if (action !== 'open') command.revision = record.revision;
    const applied = applyCommand(record, command, user, { now, draw, roundId: Utilities.getUuid() });
    const updates = {};
    updates[root + '/record'] = applied.record;
    updates[root + '/ranking'] = rankingEntry(user, applied.record);
    updates[root + '/event'] = applied.record.engine.lastEvent;
    databaseRequest('/', 'patch', updates);
    const saved = databaseRequest('/' + root);
    record = saved.record;
    check(saved.ranking.credits === record.game.credits && saved.event.revision === record.revision, 'atomic persistence');
    const replay = applyCommand(record, command, user, { now, draw, roundId: Utilities.getUuid() });
    check(replay.duplicate === true && replay.record.revision === record.revision, 'persisted receipt replay');
    return applied.result;
  }
  act('open'); check(readAccount(record).credits === 500, 'welcome');
  act('bet', { index: 0 }); check(readAccount(record).credits === 495, 'bet');
  act('clear'); check(readAccount(record).credits === 500, 'refund');
  act('spinSelection', { bets: [1, 0, 0, 0, 0, 0, 0, 0] }, 3);
  let rejected = false;
  try { applyCommand(record, { action: 'settle', args: { id: record.game.pending.id, step: 0 }, revision: record.revision, requestId: 'runtime_early_settlement' }, user, { now: now + 110, draw: 0 }); }
  catch (error) { rejected = error.code === 'failed-precondition'; }
  check(rejected, 'Run cooldown');
  now += RUN_MS;
  check(act('settle', { id: record.game.pending.id, step: 0 }).win === 100, 'BAR payout');
  check(act('guess', { choice: 'big' }, 9).won === true, 'guess');
  now += RUN_MS;
  check(act('collect').amount === 200 && readAccount(record).credits === 695, 'collection');
  for (let i = 0; i < 20; i++) check(Number.isInteger(serverRandom(24)), 'random runtime');
  const result = { passed: true, at: Date.now(), checks: ['persistence', 'replay', 'welcome', 'bet', 'refund', 'Run cooldown', 'payout', 'guess', 'collect', 'random'], syntheticOnly: true };
  databaseRequest('/backendChecks/latestRuntime', 'put', result);
  console.log(JSON.stringify(result));
}
