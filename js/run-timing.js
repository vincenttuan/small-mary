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

    function complete() {
      if (finished) return;
      finished = true;
      cancelFrame(frame);
      sound.removeEventListener('ended', complete);
      sound.removeEventListener('error', useFallback);
      sound.pause();
      onProgress(1);
      resolve({ mode: fallback ? 'silent' : 'audio' });
    }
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
    sound.currentTime = 0;
    sound.addEventListener('ended', complete);
    sound.addEventListener('error', useFallback);
    onProgress(0);
    try { sound.play()?.catch(useFallback); }
    catch { useFallback(); }
    frame = requestFrame(tick);
  });
}
