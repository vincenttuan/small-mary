export const DAILY_POINTS = 150;
export function taipeiDay(timestamp) {
  if (!Number.isFinite(timestamp) || timestamp < 0) throw new Error('日期無法確認。');
  return new Date(timestamp + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}
export function dailyReceipt(value) {
  if (!value || value.amount !== DAILY_POINTS || !/^\d{4}-\d{2}-\d{2}$/.test(value.day || '') ||
      value.id !== `daily-${value.day}` || ![value.at, value.revision, value.beforeCredits, value.afterCredits].every(n => Number.isSafeInteger(n) && n >= 0) ||
      value.afterCredits !== value.beforeCredits + DAILY_POINTS || taipeiDay(value.at) !== value.day) return null;
  return { ...value };
}
// This clock is for button presentation only. The backend chooses its own date.
export function hasCheckedIn(value, estimatedNow) {
  return typeof value?.day === 'string' && value.day >= taipeiDay(estimatedNow);
}
