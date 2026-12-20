import test from 'node:test';
import assert from 'node:assert/strict';
import { createCollectionSound } from '../js/collection-sound.js';
import { animateCollection } from '../js/collection.js';

function fixture() {
  const voices = [], gains = [];
  const context = { state: 'running', currentTime: 0, destination: {},
    createOscillator() {
      const voice = { frequency: { setValueAtTime(f,t) { voice.frequencyValue=f; voice.at=t; } },
        connect() {}, disconnect() {}, start(t) { this.startAt=t; }, stop(t) { this.stopAt=t; this.stopped=true; } };
      voices.push(voice); return voice;
    },
    createGain() {
      const values=[]; gains.push(values);
      return { connect() {}, disconnect() {}, gain: {
        setValueAtTime: (v,t)=>values.push([v,t]), linearRampToValueAtTime: (v,t)=>values.push([v,t]),
        exponentialRampToValueAtTime: (v,t)=>values.push([v,t]) } };
    } };
  let time = 1000;
  return { context, voices, gains, sound: createCollectionSound(()=>context, () => time),
    tick(ms) { time = 1000 + ms; context.currentTime = ms / 1000; } };
}
test('7PK count tones follow the display clock, strictly over 60ms apart', () => {
  const f=fixture(); f.sound.play('count');
  f.context.currentTime=.25; f.sound.play('count');
  for (const ms of [45, 50, 60]) { f.tick(ms); f.sound.play('count'); }
  assert.equal(f.voices.length,1); assert.equal(f.voices[0].frequencyValue,1568);
  assert.equal(f.voices[0].type,'square'); assert.deepEqual(f.gains[0],[[0,0],[.045*.32,.004],[.0001,.035]]);
  f.tick(61); f.sound.play('count'); assert.equal(f.voices.length,2);
  f.sound.stop(); assert.ok(f.voices.every(v=>v.stopAt===undefined));
});
test('7PK starts counting on the first reading and lets the last tick overlap the chime', async () => {
  const f = fixture();
  let frame;
  f.sound.play('button');
  const done = animateCollection({ amount: 5, credits: 100,
    requestFrame: fn => { frame = fn; }, cancelFrame: () => { frame = null; },
    onStep: () => f.sound.play('count') });
  for (let ms = 0; ms <= 480; ms += 16) { f.tick(ms); frame(ms); }
  await done;
  assert.deepEqual(f.voices.map(v => [v.frequencyValue, v.startAt]), [
    [440, 0], [1568, 0], [1568, .352], [1568, .416], [1568, .480],
  ]);
  f.sound.play('collect');
  assert.ok(f.voices[4].stopAt > f.voices[5].startAt);
  f.sound.play('button'); f.sound.play('count');
  assert.deepEqual(f.voices.slice(-2).map(v => v.frequencyValue), [440, 1568]);
});
test('confirmation chime matches the four rising 7PK tones, and stop cancels scheduled notes', () => {
  const f=fixture(); f.sound.play('collect');
  assert.deepEqual(f.voices.map(v=>v.frequencyValue),[784,1047,1319,1568]);
  assert.deepEqual(f.voices.map(v=>v.startAt),[0,.06,.12,.18]);
  assert.equal(f.gains[0][1][0],.08*.32);
  f.sound.stop(); assert.ok(f.voices.every(v=>v.stopAt===undefined));
  f.context.state='suspended'; f.sound.play('count'); f.sound.play('collect'); assert.equal(f.voices.length,4);
});
