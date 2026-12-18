// A timeout means unknown outcome, never a refund or permission for a new bet.
// Realtime receipts can finish the UI independently; do not amplify a slow
// Apps Script queue by automatically posting every request a second time.
import { createQuotaGuard } from './arcade-quota.js?v=27b393ee990d2438';
const sharedQuotaGuard=createQuotaGuard();
export async function sendBackend({ endpoint, command, getToken, isCurrent,
  fetcher = fetch, timeoutMs = 20000, quotaGuard=sharedQuotaGuard, onUsage=()=>{}, isUsageCurrent=isCurrent }) {
  quotaGuard.assertAllowed();
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(Object.assign(new Error('連線較慢，結果仍會自動同步；重試同一操作不會重複扣分。'), { code: 'unavailable' }));
    }, timeoutMs);
  });
  try {
    return await Promise.race([timeout, (async () => {
      const idToken = await getToken();
      if (controller.signal.aborted || !isCurrent()) throw new Error('帳號或連線狀態已變更。');
      quotaGuard.assertAllowed();
      const response = await fetcher(endpoint, { method: 'POST', credentials: 'omit',
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
        body: JSON.stringify({ idToken, command }), signal: controller.signal });
      if (!response.ok) throw Object.assign(new Error('後端連線暫時不穩，請稍候重試同一操作。'), { code: 'unavailable' });
      const payload = await response.json();
      // Receipt confirmation may already have finished the game. The original
      // HTTP still has its original deadline; never send another usage request.
      if (!controller.signal.aborted && isUsageCurrent()) {
        try { if (payload.usage) Promise.resolve(onUsage(payload.usage)).catch(()=>{}); } catch { /* advisory only */ }
      }
      quotaGuard.observe(payload.error);quotaGuard.observe(payload.quota);
      if (!payload.ok) throw Object.assign(new Error(payload.error?.message || '操作未完成。'), {
        code:payload.error?.code||'internal',reason:payload.error?.reason,scope:payload.error?.scope,retryAfterMs:payload.error?.retryAfterMs });
      return payload.data;
    })()]);
  } finally { clearTimeout(timer); }
}
