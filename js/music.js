import { createCollectionSound } from './collection-sound.js?v=2dd6adc6d7297fbd';

export function roundMusic({ sound, hidden, bonus, pending, guessing = false, collecting = false }) {
  if (!sound || hidden) return null;
  if (collecting) return null;
  // The guess timeline owns its one-shot Run soundtrack.
  if (guessing) return null;
  return bonus > 0 && !pending ? 'Bingo2B' : null;
}

// Unlock the context inside the actual click/keyboard event, before network
// transactions or the Run soundtrack finish. Later wins need no new gesture.
export function createMusicPlayer({
  createContext = () => new (globalThis.AudioContext || globalThis.webkitAudioContext)(),
  load = async name => {
    const response = await fetch(`./assets/sounds/${name}.mp3?v=2dd6adc6d7297fbd`);
    if (!response.ok) throw new Error(`音樂載入失敗：${name}`);
    return response.arrayBuffer();
  },
  onStatus = () => {},
} = {}) {
  let context, gain, source, wanted = null, playing = null, generation = 0;
  let starting = null;
  const buffers = new Map();
  const collectionSound = createCollectionSound(() => context);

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
    playCollectionSound: collectionSound.play,
    stopCollectionSounds: collectionSound.stop,
    createRunSound() {
      const events = new EventTarget();
      let runSource = null, runGain = null, decoded = null;
      let startedAt = 0, position = 0, ended = false, muted = false, ticket = 0;
      return {
        get duration() { return decoded?.duration ?? NaN; },
        get currentTime() {
          return runSource ? Math.min(decoded.duration, Math.max(0, context.currentTime - startedAt)) : position;
        },
        set currentTime(value) { position = value; },
        get ended() { return ended; },
        get muted() { return muted; },
        set muted(value) { muted = value; if (runGain) runGain.gain.value = muted ? 0 : 1; },
        addEventListener: (...args) => events.addEventListener(...args),
        removeEventListener: (...args) => events.removeEventListener(...args),
        async play() {
          const request = ++ticket;
          ended = false;
          if (!context || context.state !== 'running') throw new Error('Audio context is not running');
          decoded = await buffer('Run');
          if (request !== ticket) return;
          if (context.state !== 'running') throw new Error('Audio context is suspended');
          runGain = context.createGain();
          runGain.gain.value = muted ? 0 : 1; runGain.connect(context.destination);
          const next = context.createBufferSource();
          next.buffer = decoded; next.loop = false; next.connect(runGain);
          next.onended = () => {
            if (runSource !== next) return;
            ended = true; position = decoded.duration;
            events.dispatchEvent(new Event('ended'));
          };
          startedAt = context.currentTime; runSource = next; next.start();
        },
        pause() {
          ++ticket;
          if (runSource) {
            position = this.currentTime;
            runSource.onended = null;
            try { runSource.stop(); } catch { /* Already ended. */ }
            runSource.disconnect(); runSource = null;
          }
          runGain?.disconnect(); runGain = null;
        },
      };
    },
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
