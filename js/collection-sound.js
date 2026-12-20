// Match 7PK's display-step cadence. AudioContext time only schedules the notes.
export function createCollectionSound(getContext, now = () => performance.now()) {
  const voices = new Set();
  let lastCount = 0;
  function stop() {
    lastCount = 0;
    for (const voice of voices) {
      try { voice.osc.stop(); } catch { /* Already ended. */ }
      voice.osc.disconnect(); voice.gain.disconnect();
    }
    voices.clear();
  }
  function tone(ctx, frequency, delay, duration, volume) {
    const time = ctx.currentTime + delay, osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = 'square'; osc.frequency.setValueAtTime(frequency, time);
    gain.gain.setValueAtTime(0, time);
    gain.gain.linearRampToValueAtTime(volume * .32, time + .004);
    gain.gain.exponentialRampToValueAtTime(.0001, time + duration);
    osc.connect(gain); gain.connect(ctx.destination);
    const voice = { osc, gain }; voices.add(voice);
    osc.onended = () => { voices.delete(voice); osc.disconnect(); gain.disconnect(); };
    osc.start(time); osc.stop(time + duration + .02);
  }
  function play(name) {
    const ctx = getContext();
    if (!ctx || ctx.state !== 'running') return;
    try {
      if (name === 'button') { stop(); tone(ctx, 440, 0, .055, .08); }
      if (name === 'count' && now() - lastCount > 60) {
        tone(ctx, 1568, 0, .035, .045);
        lastCount = now();
      }
      if (name === 'collect') [784, 1047, 1319, 1568].forEach((f, i) => tone(ctx, f, i * .06, .12, .08));
    } catch { stop(); /* Audio failure must not interrupt score confirmation. */ }
  }
  return { play, stop };
}
