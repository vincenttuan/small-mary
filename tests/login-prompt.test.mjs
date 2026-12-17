import test from 'node:test';
import assert from 'node:assert/strict';
import { createLoginPrompt } from '../js/login-prompt.js';
function fixture() {
  const control = () => ({ events: {}, addEventListener(type, fn) { this.events[type] = fn; } });
  const dialog = { open: false, shows: 0, showModal() { this.open = true; this.shows++; }, close() { this.open = false; } };
  const panel = {}, opener = control(), later = control();
  return { dialog, panel, opener, later, prompt: createLoginPrompt({ dialog, panel, opener, later }) };
}
test('login dialog waits for auth, opens automatically only for a signed-out session', () => {
  const f = fixture(); f.prompt.session(null, true); assert.equal(f.dialog.open, false);
  assert.equal(f.opener.disabled, true);
  f.prompt.session(null, false); assert.equal(f.dialog.open, true); assert.equal(f.dialog.shows, 1);
  f.prompt.session(null, false); assert.equal(f.dialog.shows, 1);
});
test('restored signed-in user skips the prompt; logout opens it again', () => {
  const f = fixture(); f.prompt.session(null, true); f.prompt.session({uid:'preserved'}, false);
  assert.equal(f.dialog.shows, 0); assert.equal(f.opener.hidden, true); assert.equal(f.panel.hidden, true);
  f.prompt.session(null, false); assert.equal(f.dialog.open, true);
  f.prompt.session({uid:'preserved'}, false); assert.equal(f.dialog.open, false);
});
test('later dismisses the dialog; manual opener reopens without starting OAuth', () => {
  const f = fixture(); f.prompt.session(null, false); f.later.events.click();
  assert.equal(f.dialog.open, false); f.opener.events.click(); assert.equal(f.dialog.open, true);
});
