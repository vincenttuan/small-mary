import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { installHaptics } from '../js/haptics.js';

function fixture(navigator) {
  const listeners = [], pulses = [];
  const document = { hidden: false, addEventListener(type, callback, options) { listeners.push({ type, callback, options }); } };
  const device = navigator || { vibrate: ms => pulses.push(ms) };
  installHaptics(document, device); installHaptics(document, device);
  const control = { matches: () => false, closest: () => null };
  const event = { isTrusted: true, target: { closest: () => control } };
  return { document, listeners, pulses, control, event, click: () => listeners[0].callback(event) };
}

test('shared capture listener gives one immediate pulse per real control click', () => {
  const f = fixture(); assert.equal(f.listeners.length, 1);
  assert.equal(f.listeners[0].type, 'click'); assert.equal(f.listeners[0].options.capture, true);
  f.click(); f.click(); assert.deepEqual(f.pulses, [20, 20]);
});

test('disabled, inert, hidden, synthetic and non-control clicks never vibrate', () => {
  for (const change of [f => { f.control.matches = () => true; }, f => { f.control.closest = () => ({}); },
    f => { f.document.hidden = true; }, f => { f.event.isTrusted = false; }, f => { f.event.target.closest = () => null; }]) {
    const f = fixture(); change(f); f.click(); assert.deepEqual(f.pulses, []);
  }
});

test('unsupported, blocked and throwing vibration implementations cannot break clicks', () => {
  for (const navigator of [{}, { vibrate: () => false }, { vibrate() { throw Error('blocked'); } }]) {
    assert.doesNotThrow(() => fixture(navigator).click());
  }
});

test('every HTML UI loads the shared haptics module', async () => {
  for (const page of ['index.html', 'player.html', 'monitor.html', 'tests/account-preview.html',
    'tests/gift-preview.html', 'tests/reward-preview.html', 'tests/update-preview.html']) {
    const html = await readFile(new URL('../' + page, import.meta.url), 'utf8');
    assert.match(html, /<script type="module" src="[^\"]*\/js\/haptics\.js(?:\?v=[^\"]+)?"><\/script>/, page);
  }
});
