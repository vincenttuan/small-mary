export function roundMusic({ sound, hidden, bonus, pending, guessing = false, collecting = false }) {
  if (!sound || hidden) return null;
  if (collecting) return 'uDo';
  if (guessing) return 'Run';
  return bonus > 0 && !pending ? 'Bingo2B' : null;
}

// Unlock the context inside the actual click/keyboard event, before network
// transactions or the Run soundtrack finish. Later wins need no new gesture.
export function createMusicPlayer({
  createContext = () => new (globalThis.AudioContext || globalThis.webkitAudioContext)(),
  load = async name => {
    const response = await fetch(`./assets/sounds/${name}.mp3${name === 'Run' ? '?v=louder1' : ''}`);
    if (!response.ok) throw new Error(`音樂載入失敗：${name}`);
    return response.arrayBuffer();
  },
  onStatus = () => {},
} = {}) {
  let context, gain, source, wanted = null, playing = null, generation = 0;
  let starting = null;
  const buffers = new Map();

  function report(status, track = wanted) { onStatus({ status, track }); }
  function stop() {
    if (source) {
      source.onended = null;
      try { source.stop(); } catch { /* Already stopped. */ }
      source.disconnect(); source = null;
    }
    playing = null;
  }
  function buffer(name) {
    if (!buffers.has(name)) {
      const request = Promise.resolve().then(() => load(name))
        .then(bytes => context.decodeAudioData(bytes))
        .catch(error => { buffers.delete(name); throw error; });
      buffers.set(name, request);
    }
    return buffers.get(name);
  }
  async function start() {
    if (!wanted) return;
    if (!context || context.state !== 'running') { report('blocked'); return; }
    if (playing === wanted && source) { report('playing'); return; }
    if (starting === generation) return;
    const ticket = generation, name = wanted;
    starting = ticket; report('loading');
    try {
      const decoded = await buffer(name);
      if (ticket !== generation || name !== wanted) return;
      if (context.state !== 'running') { report('blocked'); return; }
      stop();
      gain.gain.value = name === 'Run' ? 1 : .45;
      const next = context.createBufferSource();
      next.buffer = decoded; next.loop = true; next.connect(gain);
      next.onended = () => {
        if (source !== next) return;
        source = null; playing = null;
        report('blocked');
      };
      next.start(); source = next; playing = name; report('playing');
    } catch { if (ticket === generation && wanted === name) report('error'); }
    finally { if (starting === ticket) starting = null; }
  }
  return {
    unlock() {
      try {
        if (!context) {
          context = createContext();
          gain = context.createGain(); gain.gain.value = .45; gain.connect(context.destination);
          context.addEventListener('statechange', () => {
            if (context.state === 'running') void start();
            else if (wanted) report('blocked');
          });
        }
        // Call resume synchronously in the gesture, not after awaiting a fetch.
        const resumed = context.resume();
        for (const name of ['Bingo2B', 'uDo', 'Run']) void buffer(name).catch(() => {});
        Promise.resolve(resumed).then(() => start()).catch(() => { if (wanted) report('blocked'); });
      } catch { if (wanted) report('error'); }
    },
    setTrack(name) {
      if (name !== wanted) {
        wanted = name; generation++; starting = null; stop();
      }
      if (!wanted) { report('stopped'); return; }
      void start();
    },
  };
}
