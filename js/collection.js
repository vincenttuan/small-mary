// Visual transfer only: callers keep this preview separate from saved balances
// and wait for server confirmation before unlocking play or claiming success.
// Never catch up by skipping values after a slow frame: each visible step is 1.
export function animateCollection({ amount, credits, onStep, signal,
  requestFrame = requestAnimationFrame, cancelFrame = cancelAnimationFrame }) {
  return new Promise(resolve => {
    let remaining = amount;
    let frame;
    let lastTime;
    const finish = () => {
      cancelFrame(frame);
      signal?.removeEventListener('abort', finish);
      resolve();
    };
    onStep({ bonus: remaining, credits });
    if (!remaining || signal?.aborted) { finish(); return; }
    signal?.addEventListener('abort', finish, { once: true });
    const tick = time => {
      if (lastTime === undefined) lastTime = time;
      if (time - lastTime >= 32) {
        lastTime = time;
        remaining--;
        onStep({ bonus: remaining, credits: credits + (amount - remaining) });
        if (!remaining) { finish(); return; }
      }
      frame = requestFrame(tick);
    };
    frame = requestFrame(tick);
  });
}
