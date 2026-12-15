// Optional information only. Maintenance, offline and save-error notices are
// managed separately and are NEVER dismissed by this controller.
export function createAnnouncement({ document, storage, setTimer = setTimeout, clearTimer = clearTimeout }) {
  const banner = document.getElementById('reopening-notice');
  const key = 'small-mary:notice-seen:reopening-20261216';
  let eligible = false, known = false, timer = null, uid = null;
  const read = k => { try { return storage?.getItem(k) === 'true'; } catch { return false; } };
  function dismiss() {
    known = true; banner.hidden = true;
    if (timer !== null) clearTimer(timer); timer = null;
    try { storage?.setItem(key, 'true'); } catch {}
  }
  function render() {
    if (read(key) || (uid && read(`small-mary:reward-seen:${uid}:reopening-20261216`))) known = true;
    banner.hidden = !eligible || known;
    if (banner.hidden || document.hidden) { if (timer !== null) clearTimer(timer); timer = null; }
    else if (timer === null) timer = setTimer(dismiss, 8000);
  }
  document.getElementById('reopening-close').addEventListener('click', dismiss);
  document.addEventListener('visibilitychange', render);
  return {
    dismiss,
    session(value) { uid = value; render(); },
    update(status) { eligible = status?.gameEnabled === true && status?.rewardCampaignId === 'reopening-20261216'; render(); },
  };
}
