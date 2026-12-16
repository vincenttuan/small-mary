import test from 'node:test';
import assert from 'node:assert/strict';
import { rankLeaderboard, leaderboardEntry, countryLabel, googleAvatar } from '../js/leaderboard.js';

test('leaderboard includes zero balances and caps descending rankings at 100', () => {
  const small = { a: { name: 'A', credits: 0 }, b: { name: 'B', credits: 20 }, c: { name: 'C', credits: 0 } };
  assert.deepEqual(rankLeaderboard(small).map(e => e.credits), [20, 0, 0]);
  const many = Object.fromEntries(Array.from({ length: 125 }, (_, i) => [`u${i}`, { name: '玩家', credits: i }]));
  const ranked = rankLeaderboard(many);
  assert.equal(ranked.length, 100); assert.equal(ranked[0].credits, 124); assert.equal(ranked[99].credits, 25);
  assert.equal(ranked[99].rank, 100);
  assert.deepEqual(rankLeaderboard({}), []);
});
test('equal scores have a stable order and invalid balances are omitted', () => {
  assert.deepEqual(rankLeaderboard({ a: { credits: 0 }, c: { credits: 0 }, b: { credits: 0 }, x: { credits: -1 }, y: { credits: '99' } }).map(e => e.uid), ['c', 'b', 'a']);
});
test('competition ranks share ties and skip every occupied position', () => {
  for (const [scores, expected] of [
    [[100,90,90,80],[1,2,2,4]],
    [[100,100,100,50,50,0],[1,1,1,4,4,6]],
    [[0,0,0],[1,1,1]],
  ]) {
    const entries=Object.fromEntries(scores.map((credits,i)=>['user'+i,{credits}]));
    assert.deepEqual(rankLeaderboard(entries).map(e=>e.rank),expected);
  }
});
test('ties crossing the 100-player limit keep their shared competition rank', () => {
  const entries=Object.fromEntries(Array.from({length:105},(_,i)=>['user'+i,{credits:i<98 ? 1000-i : 0}]));
  const ranked=rankLeaderboard(entries);
  assert.equal(ranked.length,100);
  assert.deepEqual(ranked.slice(-3).map(e=>e.rank),[98,99,99]);
});
test('Google avatar is optional and missing country stays blank without inferring from locale', () => {
  const photoURL = 'https://lh3.googleusercontent.com/a/avatar';
  assert.deepEqual(leaderboardEntry({ displayName: '小瑪莉', photoURL, locale: 'zh-TW' }, 0), { name: '小瑪莉', photoURL, credits: 0, country: '' });
  assert.equal(countryLabel(''), ''); assert.equal(countryLabel(undefined), '');
  assert.match(countryLabel('TW'), /台灣/);
  assert.equal(googleAvatar('javascript:alert(1)'), '');
  assert.equal(googleAvatar('https://lh3.googleusercontent.com.attacker.test/a'), '');
  assert.equal(leaderboardEntry({ email: 'secret@example.com' }, 0).name, '玩家');
  assert.equal(leaderboardEntry({ displayName: 'secret@example.com' }, 0).name, '玩家');
});
