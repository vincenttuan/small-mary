import test from 'node:test';
import assert from 'node:assert/strict';
import { createMusicPlayer, roundMusic } from '../js/music.js';
import { BOARD, initialState, startSpin, settleSpin, guess } from '../js/core.js';
const flush = () => new Promise(resolve => setImmediate(resolve));
function fixture(load = async name => name) {
  const sources = [], reports = [], loads = [];
  const gain = { gain: {}, connect() {} };
  let inGesture = false;
  const context = {
    state: 'suspended', destination: {},
    resume() { assert.ok(inGesture, 'resume must happen synchronously inside input'); this.state = 'running'; return Promise.resolve(); },
    addEventListener() {},
    createGain: () => gain,
    decodeAudioData: async name => ({ name }),
    createBufferSource() {
      const source = { starts: 0, stops: 0, connect() {}, disconnect() {},
        start() { this.starts++; }, stop() { this.stops++; } };
      sources.push(source); return source;
    },
  };
  const player = createMusicPlayer({ createContext: () => context,
    load: name => { loads.push(name); return load(name); }, onStatus: value => reports.push(value) });
  return { player, sources, reports, loads, gain,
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
test('Big/Small uses full-volume Run, resumes Bingo2B after a win and stops after a loss', async () => {
  const f = fixture(); f.unlock(); await flush();
  const state = initialState(); state.bets.fill(1);
  startSpin(state, () => 14, 'apple'); settleSpin(state, 'apple', 0);
  f.player.setTrack(musicFor(state)); await flush();
  assert.ok(f.loads.includes('Run'), 'Run is preloaded in the input gesture');
  assert.equal(f.sources[0].buffer.name, 'Bingo2B');
  f.player.setTrack(musicFor(state, { guessing: true })); await flush();
  assert.equal(f.sources[0].stops, 1);
  assert.equal(f.sources[1].buffer.name, 'Run');
  assert.equal(f.gain.gain.value, 1);
  guess(state, 'big', () => 6);
  f.player.setTrack(musicFor(state, { guessing: true })); await flush();
  assert.equal(f.sources.length, 2, 'cloud rerender does not restart Run');
  f.player.setTrack(musicFor(state)); await flush();
  assert.equal(f.sources[1].stops, 1);
  assert.equal(f.sources[2].buffer.name, 'Bingo2B');
  assert.equal(f.gain.gain.value, .45);
  guess(state, 'small', () => 9);
  f.player.setTrack(musicFor(state, { guessing: true })); await flush();
  assert.equal(f.sources[2].stops, 1);
  assert.equal(f.sources[3].buffer.name, 'Run');
  assert.equal(f.sources[3].stops, 0, 'loss animation still plays Run');
  f.player.setTrack(musicFor(state)); await flush();
  assert.equal(f.sources[3].stops, 1);
  assert.equal(f.reports.at(-1).status, 'stopped');
});
test('Score switches to looping uDo until collection finishes', async () => {
  const f = fixture(); f.unlock(); await flush();
  f.player.setTrack('Bingo2B'); await flush();
  f.player.setTrack(roundMusic({ sound: true, bonus: 0, collecting: true })); await flush();
  assert.equal(f.sources[0].stops, 1);
  assert.equal(f.sources[1].buffer.name, 'uDo'); assert.equal(f.sources[1].loop, true);
  f.player.setTrack(roundMusic({ sound: true, bonus: 0 }));
  assert.equal(f.sources[1].stops, 1);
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
