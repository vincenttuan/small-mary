import test from 'node:test';
import assert from 'node:assert/strict';
import { createMusicPlayer, roundMusic } from '../js/music.js';
import { BOARD, initialState, startSpin, settleSpin, guess } from '../js/core.js';
import { playRunTimeline, RUN_DURATION_SECONDS } from '../js/run-timing.js';
const flush = () => new Promise(resolve => setImmediate(resolve));
function fixture(load = async name => name) {
  const sources = [], reports = [], loads = [];
  const gain = { gain: {}, connect() {}, disconnect() {} };
  let inGesture = false;
  const context = {
    state: 'suspended', destination: {}, currentTime: 0,
    resume() { assert.ok(inGesture, 'resume must happen synchronously inside input'); this.state = 'running'; return Promise.resolve(); },
    addEventListener() {},
    createGain: () => gain,
    decodeAudioData: async name => ({ name, duration: RUN_DURATION_SECONDS }),
    createBufferSource() {
      const source = { starts: 0, stops: 0, connect() {}, disconnect() {},
        start() { this.starts++; }, stop() { this.stops++; } };
      sources.push(source); return source;
    },
  };
  const player = createMusicPlayer({ createContext: () => context,
    load: name => { loads.push(name); return load(name); }, onStatus: value => reports.push(value) });
  return { player, sources, reports, loads, gain, context,
    unlock() { inGesture = true; player.unlock(); inGesture = false; } };
}
const musicFor = (state, extra = {}) => roundMusic({ ...state, hidden: false, ...extra });

for (let index = 0; index < BOARD.length; index++) {
  const cell = BOARD[index];
  test(`board ${index}: ${cell.small ? 'small ' : ''}${cell.id} has the correct post-run music`, async () => {
    const f = fixture(); f.unlock(); await flush();
    const state = initialState(); state.bets.fill(1);
    startSpin(state, () => index, 'audio');
    f.player.setTrack(musicFor(state));
    assert.equal(f.sources.length, 0);
    const result = settleSpin(state, 'audio', 0, () => 2);
    if (result.kind === 'again') {
      f.player.setTrack(musicFor(state)); await flush();
      assert.equal(f.sources.length, 0, 'free spin continues Run without win reminder');
      settleSpin(state, 'audio', 1);
    }
    assert.ok(state.bonus > 0);
    f.player.setTrack(musicFor(state)); await flush();
    assert.equal(f.sources.length, 1);
    assert.equal(f.sources[0].buffer.name, 'Bingo2B');
    assert.equal(f.sources[0].loop, true);
    assert.equal(f.sources[0].starts, 1);
    assert.deepEqual(f.reports.at(-1), { status: 'playing', track: 'Bingo2B' });
    f.player.setTrack(musicFor(state)); await flush();
    assert.equal(f.sources.length, 1, 'cloud rerenders do not restart music');
  });
}
test('Big/Small waits for the full Run audio ended event, then resumes the correct music', async () => {
  const f = fixture(); f.unlock(); await flush();
  const state = initialState(); state.bets.fill(1);
  startSpin(state, () => 14, 'apple'); settleSpin(state, 'apple', 0);
  f.player.setTrack(musicFor(state)); await flush();
  assert.ok(f.loads.includes('Run'), 'Run is preloaded in the input gesture');
  assert.equal(f.sources[0].buffer.name, 'Bingo2B');
  f.player.setTrack(musicFor(state, { guessing: true })); await flush();
  assert.equal(f.sources[0].stops, 1);
  for (const choice of ['big', 'small']) {
    guess(state, choice, () => 6);
    f.player.setTrack(musicFor(state, { guessing: true })); await flush();
    const run = f.player.createRunSound();
    const progress = []; let frame, time = 0, finished = false;
    const done = playRunTimeline(run, p => progress.push(p), {
      now: () => time, requestFrame: fn => { frame = fn; return 1; }, cancelFrame: () => {},
    }).then(result => { finished = true; return result; });
    await flush();
    const source = f.sources.at(-1), startedAt = f.context.currentTime;
    assert.equal(source.buffer.name, 'Run'); assert.equal(source.loop, false);
    assert.equal(f.gain.gain.value, 1);
    f.context.currentTime = startedAt + 2; time = 2000; frame();
    assert.ok(Math.abs(progress.at(-1) - 2 / RUN_DURATION_SECONDS) < .000001);
    time = 6000; frame();
    assert.equal(finished, false, 'wall time cannot finish before the audio');
    f.context.currentTime = startedAt + RUN_DURATION_SECONDS; frame(); await flush();
    assert.equal(finished, false, 'nominal duration still waits for onended');
    f.player.setTrack(musicFor(state, { guessing: true })); await flush();
    assert.equal(f.sources.at(-1), source, 'cloud rerender does not restart Run');
    source.onended();
    assert.equal((await done).mode, 'audio'); assert.equal(progress.at(-1), 1);
    assert.equal(source.stops, 1);
    f.player.setTrack(musicFor(state)); await flush();
    if (choice === 'big') {
      assert.equal(f.sources.at(-1).buffer.name, 'Bingo2B');
      assert.equal(f.gain.gain.value, .45);
    } else assert.equal(f.reports.at(-1).status, 'stopped');
  }
});

test('muted guess Run keeps its audio clock and stops a pending download safely', async () => {
  const f = fixture(); f.unlock(); await flush();
  const run = f.player.createRunSound(); run.muted = true;
  await run.play();
  assert.equal(f.gain.gain.value, 0);
  f.context.currentTime = 3;
  assert.equal(run.currentTime, 3); assert.equal(run.ended, false);
  run.muted = false; assert.equal(f.gain.gain.value, 1);
  run.pause(); assert.equal(f.sources[0].stops, 1);
  let resolve;
  const slow = fixture(name => name === 'Run' ? new Promise(r => { resolve = r; }) : name);
  slow.unlock(); await flush();
  const pendingRun = slow.player.createRunSound();
  const playback = pendingRun.play(); pendingRun.pause();
  resolve('Run'); await playback;
  assert.equal(slow.sources.length, 0);
});
test('Score silences the win loop so synchronized 7PK counting tones can play', async () => {
  const f = fixture(); f.unlock(); await flush();
  f.player.setTrack('Bingo2B'); await flush();
  f.player.setTrack(roundMusic({ sound: true, bonus: 0, collecting: true })); await flush();
  assert.equal(f.sources[0].stops, 1);
  assert.equal(f.sources.length, 1);
  assert.equal(roundMusic({ sound: true, bonus: 100, collecting: true }), null);
  f.player.setTrack(roundMusic({ sound: true, bonus: 0 }));
  assert.equal(f.sources.length, 1);
});
test('unbet outcomes, mute and hidden pages have no win music', () => {
  const state = initialState(); state.bets[0] = 1;
  startSpin(state, () => 14, 'miss'); settleSpin(state, 'miss', 0);
  assert.equal(musicFor(state), null);
  state.bonus = 10;
  assert.equal(musicFor(state, { sound: false }), null);
  assert.equal(musicFor(state, { hidden: true }), null);
  assert.equal(musicFor(state, { guessing: true, sound: false }), null);
  assert.equal(musicFor(state, { guessing: true, hidden: true }), null);
});
test('restored win waits for a gesture, then starts without touching the balance', async () => {
  const f = fixture(); f.player.setTrack('Bingo2B'); await flush();
  assert.equal(f.reports.at(-1).status, 'blocked'); assert.equal(f.sources.length, 0);
  f.unlock(); await flush();
  assert.equal(f.reports.at(-1).status, 'playing');
});
test('slow audio download cannot start stale music after mute or collection completion', async () => {
  const resolves = {};
  const f = fixture(name => new Promise(resolve => { resolves[name] = resolve; }));
  f.unlock(); await flush();
  f.player.setTrack('Bingo2B'); f.player.setTrack('uDo'); f.player.setTrack(null);
  resolves.Bingo2B('Bingo2B'); resolves.uDo('uDo'); await flush();
  assert.equal(f.sources.length, 0);
  assert.equal(f.reports.at(-1).status, 'stopped');
});
test('failed music downloads can recover on the next gesture', async () => {
  let fail = true;
  const f = fixture(async name => { if (name === 'Bingo2B' && fail) throw new Error('offline'); return name; });
  f.unlock(); f.player.setTrack('Bingo2B'); await flush();
  assert.equal(f.reports.at(-1).status, 'error');
  fail = false; f.unlock(); await flush();
  assert.equal(f.reports.at(-1).status, 'playing');
});
