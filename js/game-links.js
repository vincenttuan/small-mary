// Native same-tab links; the current game is a non-interactive label.
(() => {
  const nav = document.querySelector('.arcade-game-links');
  if (!nav || nav.querySelector('[aria-current]')?.dataset.game === 'small-mary') return;
  // Small Mary already supplies shared haptics for all links.
  nav.addEventListener('click', event => {
    if (event.isTrusted && event.target.closest('a[href]')) {
      try { navigator.vibrate?.(20); } catch {}
    }
  });
})();
