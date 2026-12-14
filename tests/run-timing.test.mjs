import test from 'node:test';
import assert from 'node:assert/strict';
import { RUN_DURATION_SECONDS, playRunTimeline, wheelIndexAt } from '../js/run-timing.js';

class AudioStub extends EventTarget {
  duration = RUN_DURATION_SECONDS;
  currentTime = 0;
  loop = true;
  ended = false;
  paused = true;
  muted = false;
  play() { this.paused = false; return Promise.resolve(); }
  pause() { this.paused = true; }
  finish() { this.currentTime = this.duration; this.ended = true; this.dispatchEvent(new Event('ended')); }
}
function fixture(sound = new AudioStub()) {
  let time = 0; let id = 0; const frames = new Map(); const progress = [];
  const finished = playRunTimeline(sound, p => progress.push(p), {
    now: () => time,
    requestFrame: fn => { frames.set(++id, fn); return id; },
    cancelFrame: key => frames.delete(key),
  });
  return { sound, progress, finished, tick(ms) {
    time = ms; const pending = [...frames.values()]; frames.clear(); pending.forEach(fn => fn());
  } };
}

test('every target reaches its final position only at timeline completion', () => {
  for (let start = 0; start < 24; start++) for (let target = 0; target < 24; target++) {
    assert.equal(wheelIndexAt(start, target, 0), start);
    assert.equal(wheelIndexAt(start, target, .999999), (target + 23) % 24);
    assert.equal(wheelIndexAt(start, target, 1), target);
  }
});
test('media clock drives the wheel; wall time cannot finish an audible spin early', async () => {
  const f = fixture(); f.sound.currentTime = 1; f.tick(1000);
  const progress = f.progress.at(-1);
  f.tick(6000); assert.equal(f.progress.at(-1), progress);
  assert.ok(f.progress.every(p => p < 1));
  f.sound.finish(); assert.equal((await f.finished).mode, 'audio');
  assert.equal(f.progress.at(-1), 1); assert.equal(f.sound.loop, false);
});
test('reaching nominal duration still waits for the media ended event', async () => {
  const f = fixture(); f.sound.currentTime = f.sound.duration; f.tick(RUN_DURATION_SECONDS * 1000 + 1);
  assert.ok(f.progress.at(-1) < 1);
  f.sound.finish(); await f.finished; assert.equal(f.progress.at(-1), 1);
});
test('actual browser duration is used, including muted playback', async () => {
  const sound = new AudioStub(); sound.duration = 8;
  const f = fixture(sound); sound.currentTime = 4; f.tick(4000);
  assert.equal(f.progress.at(-1), .5);
  sound.muted = true; sound.currentTime = 6; f.tick(6000);
  assert.equal(f.progress.at(-1), .75); assert.equal(sound.paused, false);
  sound.finish(); await f.finished;
});
test('blocked playback uses the measured soundtrack duration instead of a short spin', async () => {
  const sound = new AudioStub(); sound.play = () => { throw new Error('Blocked'); };
  const f = fixture(sound); f.tick(RUN_DURATION_SECONDS * 1000 - 1); assert.ok(f.progress.at(-1) < 1);
  f.tick(RUN_DURATION_SECONDS * 1000 + 1); assert.equal((await f.finished).mode, 'silent'); assert.equal(f.progress.at(-1), 1);
});
test('failed media resumes a silent timeline from the last audible position', async () => {
  const f = fixture(); f.sound.currentTime = 2; f.tick(2000);
  f.sound.dispatchEvent(new Event('error')); assert.equal(f.sound.paused, true);
  f.tick(RUN_DURATION_SECONDS * 1000 - 1); assert.ok(f.progress.at(-1) < 1);
  f.tick(RUN_DURATION_SECONDS * 1000 + 1); assert.equal((await f.finished).mode, 'silent');
});
