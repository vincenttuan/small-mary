import { readAccount } from '../js/account-state.js';

export const REOPENING_ID = 'reopening-20261216';
export const REOPENING_POINTS = 200;

// Administrator batch only. No public game command calls this function.
// All accounts, rankings, receipts and campaign metadata share one atomic PATCH.
export function planReopeningReward(players, rankings, campaign, now) {
  if (campaign) {
    if (campaign.id !== REOPENING_ID || campaign.status !== 'complete' || campaign.amount !== REOPENING_POINTS) throw new Error('補發活動紀錄不完整，停止操作。');
    return { duplicate: true, updates: {}, summary: { count: campaign.count, total: campaign.total, at: campaign.at } };
  }
  if (!Number.isSafeInteger(now) || now < 0) throw new Error('補發時間錯誤。');
  const updates = {}, recipients = {};
  let count = 0, beforeTotal = 0, afterTotal = 0;
  for (const [uid, record] of Object.entries(players || {})) {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(uid)) throw new Error('帳號識別碼錯誤。');
    const state = readAccount(record);
    if (state.credits !== record.game.credits) throw new Error('舊版餘額需要先核對，停止整批補發。');
    if (record.rewards?.[REOPENING_ID]) throw new Error('已有個別補發紀錄但缺少活動紀錄，停止操作。');
    const beforeCredits = state.credits, afterCredits = beforeCredits + REOPENING_POINTS;
    if (!Number.isSafeInteger(afterCredits + state.bonus + state.reservedBet) || !Number.isSafeInteger(record.revision + 1)) throw new Error('分數或版本超過安全範圍。');
    const receipt = { id: REOPENING_ID, amount: REOPENING_POINTS, beforeCredits, afterCredits,
      at: now, revision: record.revision + 1 };
    updates['players/' + uid] = { ...record, revision: receipt.revision,
      game: { ...record.game, credits: afterCredits }, rewards: { ...record.rewards, [REOPENING_ID]: receipt } };
    // Preserve Google profile fields and country; never infer a country or email.
    updates['leaderboard/' + uid] = { ...(rankings?.[uid] || { name: '玩家', country: '', photoURL: '' }),
      credits: afterCredits, revision: receipt.revision };
    updates['auditEvents/' + uid + '/' + REOPENING_ID] = {
      action: 'admin-reopening-grant', at: now, revision: receipt.revision,
      before: { credits: beforeCredits, bonus: state.bonus, reservedBet: state.reservedBet },
      after: { credits: afterCredits, bonus: state.bonus, reservedBet: state.reservedBet },
      result: { campaignId: REOPENING_ID, amount: REOPENING_POINTS } };
    recipients[uid] = true; count++; beforeTotal += beforeCredits; afterTotal += afterCredits;
  }
  if (!count || !Number.isSafeInteger(afterTotal)) throw new Error('沒有可補發的帳號或總額不正確。');
  updates['rewardCampaigns/' + REOPENING_ID] = { id: REOPENING_ID, status: 'complete', amount: REOPENING_POINTS,
    at: now, count, total: count * REOPENING_POINTS, beforeTotal, afterTotal, recipients };
  return { duplicate: false, updates, summary: { count, total: count * REOPENING_POINTS, beforeTotal, afterTotal, at: now } };
}

export function verifyReopeningReward(players, rankings, campaign) {
  if (campaign?.id !== REOPENING_ID || campaign.status !== 'complete' || campaign.amount !== REOPENING_POINTS ||
      Object.keys(campaign.recipients || {}).length !== campaign.count || campaign.total !== campaign.count * REOPENING_POINTS) throw new Error('補發活動核對失敗。');
  let count = 0, beforeTotal = 0, afterTotal = 0;
  for (const uid of Object.keys(campaign.recipients)) {
    const record = players?.[uid], reward = record?.rewards?.[REOPENING_ID];
    readAccount(record);
    if (!reward || reward.id !== REOPENING_ID || reward.amount !== REOPENING_POINTS || reward.at !== campaign.at ||
        reward.afterCredits !== reward.beforeCredits + REOPENING_POINTS || !Number.isSafeInteger(reward.afterCredits) ||
        record.revision < reward.revision || rankings?.[uid]?.credits !== record.game.credits || rankings?.[uid]?.revision !== record.revision) throw new Error('個別帳號補發或排行榜核對失敗。');
    if (record.revision === reward.revision && record.game.credits !== reward.afterCredits) throw new Error('補發後餘額核對失敗。');
    count++; beforeTotal += reward.beforeCredits; afterTotal += reward.afterCredits;
  }
  if (campaign.beforeTotal !== beforeTotal || campaign.afterTotal !== afterTotal || afterTotal - beforeTotal !== campaign.total) throw new Error('補發總額核對失敗。');
  return { passed: true, count, total: campaign.total, beforeTotal, afterTotal, at: campaign.at };
}
