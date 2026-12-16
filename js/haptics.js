// One shared capture listener also covers controls created after page load.
const installed = new WeakSet();
export function installHaptics(document, navigator) {
  if (installed.has(document)) return;
  installed.add(document);
  document.addEventListener('click', event => {
    if (!event.isTrusted || document.hidden) return;
    const control = event.target?.closest?.('button, summary, [role="button"], a[href], select, input[type="button"], input[type="submit"], input[type="reset"], input[type="checkbox"], input[type="radio"]');
    if (!control || control.matches(':disabled') || control.closest('[aria-disabled="true"], [inert]')) return;
    // Run inside the user gesture, before handlers disable controls or await a server.
    // Unsupported/blocked vibration must never interrupt the original action.
    try { navigator.vibrate?.(20); } catch {}
  }, { capture: true });
}

if (typeof document !== 'undefined') installHaptics(document, globalThis.navigator);
