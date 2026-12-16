// Visual transfer only: callers keep this preview separate from saved balances
// and wait for server confirmation before unlocking play or claiming success.
export function collectionTiming(amount) {
  const speed = amount <= 50 ? 1 : amount <= 150 ? 2 : amount <= 300 ? 3 : amount <= 500 ? 4 : 5;
  return { speed, duration: Math.min(3200, amount * 32 / speed) };
}

// Larger awards count in batches; the final five points stay individually visible.
export function animateCollection({ amount, credits, onStep, signal,
  requestFrame = requestAnimationFrame, cancelFrame = cancelAnimationFrame }) {
  return new Promise(resolve => {
    let remaining = amount;
    let frame;
    let started, tailTime, finished = false;
    const tail = Math.min(5, amount), body = amount - tail;
    const bodyDuration = Math.max(0, collectionTiming(amount).duration - tail * 32);
    const finish = () => {
      if (finished) return;
      finished = true;
      cancelFrame(frame);
      signal?.removeEventListener('abort', finish);
      resolve();
    };
    onStep({ bonus: remaining, credits });
    if (!remaining || signal?.aborted) { finish(); return; }
    signal?.addEventListener('abort', finish, { once: true });
    const tick = time => {
      if (finished) return;
      if (started === undefined) started = time;
      const elapsed = Math.max(0, time - started);
      let next = remaining;
      if (body && tailTime === undefined) {
        const transferred = Math.min(body, Math.floor(body * Math.min(1, elapsed / bodyDuration)));
        next = amount - transferred;
        if (transferred === body) tailTime = time;
      } else {
        if (tailTime === undefined) tailTime = time;
        if (time - tailTime >= 32) { tailTime = time; next = remaining - 1; }
      }
      if (next < remaining) {
        remaining = next;
        onStep({ bonus: remaining, credits: credits + (amount - remaining) });
        if (!remaining) { finish(); return; }
      }
      frame = requestFrame(tick);
    };
    frame = requestFrame(tick);
  });
}
