// Version checks never read or modify account data, tokens or game balances.
export function createUpdateController({ current, href, fetchLatest, navigate, storage,
  canReload = () => false, visible = () => true, notice = () => {}, now = Date.now }) {
  let pending = null, checking = null, navigating = false;
  const valid = value => value && /^[a-f0-9]{16}$/.test(value.build) && /^\d+\.\d+\.\d+$/.test(value.version);
  const attempts = new Map();
  function flush(startup = false) {
    if (!pending || navigating || !visible() || (!startup && !canReload())) return false;
    const key = `small-mary:update:${new URL(href).pathname}:${pending.build}`;
    let previous = attempts.get(key);
    try { previous = JSON.parse(storage?.getItem(key) || 'null') || previous; } catch {}
    const time = now();
    const recent = previous && Number.isFinite(previous.at) && time >= previous.at && time - previous.at < 600000;
    if (recent && previous.count >= 2) {
      notice('新版正在發布中，稍後會再次檢查更新。'); return false;
    }
    const attempt = { at: time, count: recent ? previous.count + 1 : 1 };
    attempts.set(key, attempt);
    try { storage?.setItem(key, JSON.stringify(attempt)); } catch {}
    const target = new URL(href);
    target.searchParams.set('release', pending.build);
    target.searchParams.set('_fresh', String(time));
    navigating = true;
    notice(`正在更新至 v${pending.version}…`);
    navigate(target.href); return true;
  }
  async function check({ startup = false } = {}) {
    if (!visible() || navigating) return navigating;
    if (checking) return checking;
    checking = (async () => {
      try {
        const latest = await fetchLatest();
        if (!valid(latest)) return false;
        if (latest.build === current) { pending = null; notice(''); return false; }
        pending = latest;
        notice(`發現新版 v${latest.version}，完成本局、清除押注並關閉視窗後會自動更新。`);
        return flush(startup);
      } catch { return false; } // Offline / rollout failures must not interrupt play.
      finally { checking = null; }
    })();
    return checking;
  }
  return { check, flush };
}

let guard = () => false, controller;
export function registerUpdateGuard(next) { guard = next; }
export function flushAppUpdate() { controller?.flush(); }
export function installVersionChecks() {
  let storage;
  try { storage = sessionStorage; } catch {}
  controller = createUpdateController({
    current: document.querySelector('meta[name="app-build"]').content,
    href: location.href, storage, canReload: () => guard(), visible: () => !document.hidden,
    navigate: url => location.replace(url),
    notice: text => { const el = document.getElementById('update-notice'); el.textContent = text; el.hidden = !text; },
    async fetchLatest() {
      const url = new URL('./version.json', location.href);
      url.searchParams.set('_check', `${Date.now()}-${Math.random().toString(36).slice(2)}`);
      const response = await fetch(url, { cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(3000) });
      if (!response.ok) throw new Error('Version check unavailable');
      return response.json();
    },
  });
  const check = () => void controller.check();
  document.addEventListener('visibilitychange', check);
  window.addEventListener('focus', check);
  window.addEventListener('online', check);
  window.addEventListener('pageshow', check);
  setInterval(check, 30000);
  // A dialog can close without a game render. This flush performs no network call.
  setInterval(() => controller.flush(), 1000);
  return controller;
}
