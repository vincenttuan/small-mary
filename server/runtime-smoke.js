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
  check(act('playSelection', { bets: [1, 0, 0, 0, 0, 0, 0, 0] }, 3).win === 100, 'immediate BAR payout');
  let rejected = false;
  try { applyCommand(record, { action: 'collect', args: {}, revision: record.revision, requestId: 'runtime_early_collection' }, user, { now: now + 110, draw: 0 }); }
  catch (error) { rejected = error.code === 'failed-precondition'; }
  check(rejected, 'Run cooldown');
  now += RUN_MS;
  check(act('guess', { choice: 'big' }, 9).won === true, 'guess');
  now += RUN_MS;
  check(act('collect').amount === 200 && readAccount(record).credits === 695, 'collection');
  for (let i = 0; i < 20; i++) check(Number.isInteger(serverRandom(24)), 'random runtime');
  const grant = planReopeningReward({ synthetic: record }, { synthetic: rankingEntry(user, record) }, null, now);
  const rewardData = { players: { synthetic: grant.updates['players/synthetic'] },
    rankings: { synthetic: grant.updates['leaderboard/synthetic'] }, campaign: grant.updates['rewardCampaigns/' + REOPENING_ID] };
  databaseRequest('/', 'patch', { [root + '/rewardPlayers']: rewardData.players,
    [root + '/rewardRankings']: rewardData.rankings, [root + '/rewardCampaign']: rewardData.campaign });
  const savedReward = databaseRequest('/' + root);
  check(verifyReopeningReward(savedReward.rewardPlayers, savedReward.rewardRankings, savedReward.rewardCampaign).total === 200, 'reopening reward');
  check(planReopeningReward(savedReward.rewardPlayers, savedReward.rewardRankings, savedReward.rewardCampaign, now + 1).duplicate, 'reward replay');
  now = Date.parse('2026-12-16T15:59:59.000Z');
  check(act('checkIn').amount === 150 && record.game.credits === 845, 'daily check-in');
  rejected = false;
  try { act('checkIn'); } catch (error) { rejected = error.code === 'already-exists'; }
  check(rejected, 'same day check-in rejected');
  now = Date.parse('2026-12-16T16:00:00.000Z');
  check(act('checkIn').day === '2026-12-17' && record.game.credits === 995, 'Taipei midnight');
  for (const [symbol, index, payout] of [[0, 4, 50], [5, 18, 10]]) {
    const beforeCredits = record.game.credits, bets = Array(8).fill(0); bets[symbol] = 2;
    check(act('playSelection', { bets }, index).win === payout * 2, 'small symbol payout');
    now += RUN_MS;
    check(act('collect').amount === payout * 2 && record.game.credits === beforeCredits - 10 + payout * 2, 'small symbol collection');
  }
  const other = applyCommand(null, { action: 'open', args: {}, requestId: 'runtime_other_open_0001' }, user, { now }).record;
  const giftCommand = { action: 'gift', args: { recipientUid: 'synthetic-recipient', amount: 150 }, revision: record.revision, requestId: 'runtime_gift_request_0001' };
  const giftUser = { ...user, email: 'vincenttuan@gmail.com' }; // Synthetic UID only; never writes to a real developer account.
  const gift = planGift(record, other, giftCommand, giftUser, { name: '隔離收件者' }, null, now + 200);
  const giftUpdates = {};
  for (const [key, value] of Object.entries({ giftSender: gift.sender, giftReceiver: gift.receiver,
    giftSenderRanking: rankingEntry(user, gift.sender), giftReceiverRanking: rankingEntry(user, gift.receiver),
    giftSentAudit: gift.sentEvent, giftReceivedAudit: gift.receivedEvent, giftLedger: gift.ledger })) giftUpdates[root + '/' + key] = value;
  databaseRequest('/', 'patch', giftUpdates);
  const savedGift = databaseRequest('/' + root);
  check(savedGift.giftSender.game.credits + savedGift.giftReceiver.game.credits === record.game.credits + 500, 'gift conservation');
  check(savedGift.giftReceiver.game.credits === 650 && savedGift.giftReceivedAudit.result.amount === 150, 'gift receipt');
  check(planGift(savedGift.giftSender, null, giftCommand, user, null, savedGift.giftLedger, now + 400).duplicate, 'gift permanent replay');
  const monitorDev = { ...giftUser, uid: 'synthetic-admin' };
  const grantCommand = { action: 'adminGrant', requestId: 'runtime_admin_grant_0001', args: { recipientUids: ['synthetic-target'], amount: 1000, reason: '隔離驗收' } };
  const grantPlan = planAdminGrant({ 'synthetic-target': other }, grantCommand, monitorDev, null, now + 500);
  check(grantPlan.records['synthetic-target'].game.credits === 1500, 'admin grant');
  check(planAdminGrant(null, grantCommand, monitorDev, grantPlan.receipt, now + 600).duplicate, 'admin grant replay');
  const projection = monitorProjection(grantPlan.records['synthetic-target'], { name: '隔離玩家' }, grantPlan.events['synthetic-target']);
  check(projection.sources.adminGranted === 1000 && projection.sources.unexplained === 0, 'monitor sources');
  const suspendCommand = { action: 'moderate', requestId: 'runtime_suspend_0001', args: { targetUid: 'synthetic-target', suspended: true, expectedVersion: 0, reason: '隔離驗收' } };
  const suspended = planModeration(grantPlan.records['synthetic-target'], suspendCommand, monitorDev, null, now + 700);
  rejected = false; try { assertAccountActive(suspended.record); } catch (e) { rejected = e.code === 'permission-denied'; }
  check(rejected, 'suspension enforcement');
  databaseRequest('/', 'patch', { [root + '/monitorGrant']: grantPlan.receipt, [root + '/monitorProjection']: projection, [root + '/monitorSuspension']: suspended.receipt });
  const paths = ['/record','/ranking','/event'].map(suffix => '/' + root + suffix);
  let started = Date.now();
  const sequential = paths.map(path => databaseRequest(path)), sequentialMs = Date.now() - started;
  const readLock = LockService.getScriptLock(); readLock.waitLock(10000);
  let parallelMs;
  try {
    started = Date.now(); const parallel = databaseReadMany(paths); parallelMs = Date.now() - started;
    check(JSON.stringify(parallel) === JSON.stringify(sequential), 'parallel read consistency');
  } finally { readLock.releaseLock(); }
  const result = { passed: true, at: Date.now(), checks: ['persistence', 'replay', 'welcome', 'bet', 'refund', 'Run cooldown', 'payout', 'guess', 'collect', 'random', 'reopening reward', 'daily check-in', 'small symbol payouts', 'gifts', 'developer gifts', 'admin grant', 'admin grant replay', 'monitor sources', 'suspension enforcement', 'parallel read consistency', 'silent writes'], syntheticOnly: true,
    performance: { sequentialMs, parallelMs, readCount: 3 } };
  databaseRequest('/backendChecks/latestRuntime', 'put', result);
  console.log(JSON.stringify(result));
}
