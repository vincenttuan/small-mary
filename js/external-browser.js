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
