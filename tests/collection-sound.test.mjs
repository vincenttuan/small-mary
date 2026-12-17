import test from 'node:test';
import assert from 'node:assert/strict';
import { createCollectionSound } from '../js/collection-sound.js';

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
  return { context, voices, gains, sound: createCollectionSound(()=>context) };
}
test('5PK count tones follow updates, throttle to 45ms and use its exact envelope', () => {
  const f=fixture(); f.sound.play('count'); f.context.currentTime=.02; f.sound.play('count');
  assert.equal(f.voices.length,1); assert.equal(f.voices[0].frequencyValue,1568);
  assert.equal(f.voices[0].type,'square'); assert.deepEqual(f.gains[0],[[0,0],[.045*.32,.004],[.0001,.035]]);
  f.context.currentTime=.05; f.sound.play('count'); assert.equal(f.voices.length,2);
  f.sound.stop(); assert.ok(f.voices.every(v=>v.stopAt===undefined));
});
test('confirmation chime matches the four rising 5PK tones, and stop cancels scheduled notes', () => {
  const f=fixture(); f.sound.play('collect');
  assert.deepEqual(f.voices.map(v=>v.frequencyValue),[784,1047,1319,1568]);
  assert.deepEqual(f.voices.map(v=>v.startAt),[0,.06,.12,.18]);
  assert.equal(f.gains[0][1][0],.08*.32);
  f.sound.stop(); assert.ok(f.voices.every(v=>v.stopAt===undefined));
  f.context.state='suspended'; f.sound.play('count'); f.sound.play('collect'); assert.equal(f.voices.length,4);
});
