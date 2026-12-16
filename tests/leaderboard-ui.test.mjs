import test from 'node:test';
import assert from 'node:assert/strict';
import { setupLeaderboard } from '../js/leaderboard-ui.js';

function fixture() {
  class Element {
    children = []; listeners = {}; textContent = ''; className = '';
    classList = { add: name => { this.className += ' ' + name; } };
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children = children; }
    addEventListener(name, fn) { this.listeners[name] = fn; }
    showModal() { this.open = true; }
    close() { this.open = false; this.listeners.close?.(); }
  }
  const nodes = new Map();
  const document = { getElementById(id) { if (!nodes.has(id)) nodes.set(id, new Element()); return nodes.get(id); },
    createElement: () => new Element() };
  const ui = setupLeaderboard({ document });
  document.getElementById('leaderboard-open').listeners.click();
  const all = root => [root, ...root.children.flatMap(all)];
  return { ui, nodes, indicators: () => all(nodes.get('leaderboard-body')).filter(el => el.className.includes('leaderboard-presence')) };
}
const rows = [
  { uid: 'first', name: '玩家甲', rank: 1, credits: 500 },
  { uid: 'second', name: '玩家乙', rank: 2, credits: 300 },
  { uid: 'third', name: '玩家丙', rank: 2, credits: 300 },
  { uid: 'fourth', name: '玩家丁', rank: 4, credits: 0 },
];

test('only developer sees live presence and score ordering remains unchanged', () => {
  const f = fixture(); f.ui.session({ uid: 'admin', developer: true }); f.ui.update(rows);
  assert.ok(f.indicators().every(el => el.textContent.includes('同步中')));
  f.ui.presence({ second: { 0: { session: 'connected' } }, third: {} });
  assert.deepEqual(f.indicators().map(el => el.textContent), ['○ 離線', '● 在線', '○ 離線', '○ 離線']);
  assert.deepEqual(f.nodes.get('leaderboard-body').children.map(row => row.children[0].textContent), [1, 2, 2, 4]);
  f.ui.presence(null); assert.ok(f.indicators().every(el => el.textContent.includes('同步中')));
  f.nodes.get('leaderboard-dialog').close();
  f.ui.session({ uid: 'second', developer: false });
  assert.equal(f.nodes.get('leaderboard-body').children.length, 0);
  f.nodes.get('leaderboard-open').listeners.click(); f.ui.update(rows);
  f.ui.presence({ second: { 0: {} } });
  assert.equal(f.indicators().length, 0);
});
