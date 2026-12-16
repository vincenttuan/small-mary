// Editor-only administrator operations. doPost's allowlist exposes none of these.
function reopeningSnapshot() {
  return { players: databaseRequest('/players'), rankings: databaseRequest('/leaderboard'),
    campaign: databaseRequest('/rewardCampaigns/' + REOPENING_ID) };
}
function previewReopeningGrant() {
  const data = reopeningSnapshot();
  const plan = planReopeningReward(data.players, data.rankings, data.campaign, Date.now());
  console.log(JSON.stringify({ preview: true, duplicate: plan.duplicate, ...plan.summary }));
}
function grantReopening200() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) throw new Error('後端忙碌，請稍後重試。');
  try {
    if (databaseRequest('/serviceStatus')?.gameEnabled !== false) throw new Error('補發前必須維持遊戲暫停。');
    const data = reopeningSnapshot();
    const plan = planReopeningReward(data.players, data.rankings, data.campaign, Date.now());
    if (!plan.duplicate) databaseRequest('/', 'patch', plan.updates);
    // Read back committed data even on a duplicate run or uncertain response.
    const saved = reopeningSnapshot();
    const verified = verifyReopeningReward(saved.players, saved.rankings, saved.campaign);
    console.log(JSON.stringify({ ...verified, duplicate: plan.duplicate }));
  } finally { lock.releaseLock(); }
}
function reopenAfterRewardVerification() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) throw new Error('後端忙碌，請稍後重試。');
  try {
    const data = reopeningSnapshot();
    const verified = verifyReopeningReward(data.players, data.rankings, data.campaign);
    const runtime = databaseRequest('/backendChecks/latestRuntime');
    if (runtime?.passed !== true || runtime.syntheticOnly !== true || !runtime.checks?.includes('reopening reward') || Date.now() - runtime.at > 86400000) throw new Error('請先完成新版後端隔離驗收。');
    const status = databaseRequest('/serviceStatus');
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(status?.apiUrl || '')) throw new Error('正式後端網址未設定。');
    const openedAt = status.reopenedAt || Date.now();
    databaseRequest('/serviceStatus', 'put', { ...status, gameEnabled: true, developerTesting: false,
      reopenedAt: openedAt, rewardCampaignId: REOPENING_ID, message: '遊戲已開放。開放前既有帳號已補發 200 點，登入即可查看入帳通知。' });
    if (databaseRequest('/serviceStatus')?.gameEnabled !== true) throw new Error('開放狀態尚未確認。');
    console.log(JSON.stringify({ opened: true, openedAt, ...verified }));
  } finally { lock.releaseLock(); }
}

function enableDailyCheckIn() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) throw new Error('後端忙碌，請稍後重試。');
  try {
    const runtime = databaseRequest('/backendChecks/latestRuntime');
    if (runtime?.passed !== true || runtime.syntheticOnly !== true || !runtime.checks?.includes('daily check-in') || Date.now() - runtime.at > 86400000) throw new Error('請先完成每日打卡隔離驗收。');
    const status = databaseRequest('/serviceStatus');
    if (status?.gameEnabled !== true) throw new Error('遊戲仍在維護中。');
    databaseRequest('/serviceStatus', 'put', { ...status, dailyCheckInEnabled: true });
    console.log(JSON.stringify({ dailyCheckInEnabled: databaseRequest('/serviceStatus')?.dailyCheckInEnabled === true, amount: DAILY_POINTS, timezone: 'Asia/Taipei' }));
  } finally { lock.releaseLock(); }
}

function enableGifts() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) throw new Error('後端忙碌，請稍後重試。');
  try {
    const runtime = databaseRequest('/backendChecks/latestRuntime');
    if (runtime?.passed !== true || runtime.syntheticOnly !== true || !runtime.checks?.includes('gifts') || Date.now() - runtime.at > 86400000) throw new Error('請先完成贈送隔離驗收。');
    const status = databaseRequest('/serviceStatus');
    if (status?.gameEnabled !== true) throw new Error('遊戲仍在維護中。');
    databaseRequest('/serviceStatus', 'put', { ...status, giftsEnabled: true });
    console.log(JSON.stringify({ giftsEnabled: databaseRequest('/serviceStatus')?.giftsEnabled === true, unit: 50 }));
  } finally { lock.releaseLock(); }
}
