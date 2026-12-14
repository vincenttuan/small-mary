export const isLineBrowser = userAgent => /\bLine\//i.test(userAgent);
export function externalGameUrl(href) {
  const url = new URL('player.html', href);
  url.searchParams.set('openExternalBrowser', '1');
  return url.href;
}
export function chromeGameUrl(href, userAgent) {
  const url = new URL(externalGameUrl(href));
  if (/Android/i.test(userAgent)) {
    return `intent://${url.host}${url.pathname}${url.search}#Intent;scheme=${url.protocol.slice(0, -1)};package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(url.href)};end`;
  }
  if (/iPhone|iPad|iPod/i.test(userAgent)) {
    return url.href.replace(/^https:/, 'googlechromes:').replace(/^http:/, 'googlechrome:');
  }
  return url.href;
}

// Plain shared URLs automatically request Chrome when opened inside LINE.
// Both destinations carry the external-browser marker, so a rejected handoff
// cannot create a redirect loop. The marker never enables OAuth inside LINE.
export function openChromeFromLine({ userAgent, href, navigate, isHidden,
  schedule = setTimeout }) {
  if (!isLineBrowser(userAgent) || new URL(href).searchParams.get('openExternalBrowser') === '1') return false;
  const external = externalGameUrl(href);
  const chrome = chromeGameUrl(href, userAgent);
  try { navigate(chrome); } catch { /* Keep the visible manual controls. */ }
  if (chrome !== external) {
    schedule(() => {
      if (!isHidden()) {
        try { navigate(external); } catch { /* Manual open/copy remains available. */ }
      }
    }, 1500);
  }
  return true;
}
