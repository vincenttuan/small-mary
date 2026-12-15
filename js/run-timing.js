// Browser-decoded Run.mp3 duration, with MP3 encoder padding trimmed.
// Used only if metadata is unavailable; audible playback always uses its own clock.
export const RUN_DURATION_SECONDS = 5.851429;

export function wheelIndexAt(start, target, progress) {
  const p = Math.max(0, Math.min(1, progress));
  if (p === 1) return target;
  const steps = 72 + (target - start + 24) % 24;
  // Acceleration and deceleration affect speed, never the soundtrack duration.
  const eased = p * p * (3 - 2 * p);
  const step = Math.min(steps - 1, Math.floor(steps * eased));
  return (start + step) % 24;
}

// Before the result arrives, move forward continuously. Once known, calculate
// the remaining forward path from the current position without jumping lamps.
export function liveWheel(start) {
  let travel = 0, landing = null;
  return (progress, target) => {
    if (progress === 1) return Number.isInteger(target) ? target : null;
    if (!landing && Number.isInteger(target)) {
      const delta = (target - start - travel % 24 + 48) % 24;
      landing = { at: progress, from: travel, steps: delta + Math.ceil((1 - progress) * 2) * 24 };
    }
    if (landing) {
      const p = Math.max(0, Math.min(1, (progress - landing.at) / (1 - landing.at)));
      travel = landing.from + landing.steps * (1 - (1 - p) ** 2);
    } else travel = Math.max(travel, progress * 96);
    return (start + Math.floor(travel)) % 24;
  };
}

export function playRunTimeline(sound, onProgress, options = {}) {
  const now = options.now ?? (() => performance.now());
  const requestFrame = options.requestFrame ?? (fn => requestAnimationFrame(fn));
  const cancelFrame = options.cancelFrame ?? (id => cancelAnimationFrame(id));
  const duration = () => Number.isFinite(sound.duration) && sound.duration > 0
    ? sound.duration : RUN_DURATION_SECONDS;
  return new Promise(resolve => {
    let frame;
    let finished = false;
    let fallback = false;
    let fallbackStart = 0;
    let fallbackDuration = RUN_DURATION_SECONDS;
    let lastPosition = 0;
    let lastProgressAt = now();

    function finish(cancelled = false) {
      if (finished) return;
      finished = true;
      cancelFrame(frame);
      sound.removeEventListener('ended', complete);
      sound.removeEventListener('error', useFallback);
      options.signal?.removeEventListener('abort', abort);
      sound.pause();
      if (!cancelled) onProgress(1);
      resolve({ mode: fallback ? 'silent' : 'audio', ...(cancelled ? { cancelled: true } : {}) });
    }
    function complete() { finish(); }
    function abort() { finish(true); }
    function useFallback() {
      if (finished || fallback) return;
      fallback = true;
      fallbackDuration = duration();
      fallbackStart = now() - Math.min(sound.currentTime || 0, fallbackDuration) * 1000;
      sound.pause();
      options.onFallback?.();
    }
    function tick() {
      if (finished) return;
      if (fallback) {
        const progress = (now() - fallbackStart) / (fallbackDuration * 1000);
        if (progress >= 1) { complete(); return; }
        onProgress(Math.max(0, progress));
      } else {
        if (sound.ended) { complete(); return; }
        const position = sound.currentTime || 0;
        if (position !== lastPosition) { lastPosition = position; lastProgressAt = now(); }
        // A stalled stream freezes the lights too. Only a failed/stalled stream
        // switches to a silent timeline; it is stopped before that switch.
        if (now() - lastProgressAt > 10000) useFallback();
        else onProgress(Math.min(.999999, position / duration()));
      }
      frame = requestFrame(tick);
    }

    sound.loop = false;
    if (options.signal?.aborted) { abort(); return; }
    options.signal?.addEventListener('abort', abort, { once: true });
    sound.currentTime = 0;
    sound.addEventListener('ended', complete);
    sound.addEventListener('error', useFallback);
    onProgress(0);
    try { sound.play()?.catch(useFallback); }
    catch { useFallback(); }
    frame = requestFrame(tick);
  });
}
