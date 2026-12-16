import { countryLabel, googleAvatar } from './leaderboard.js?v=c72bc2752e0cd61c';

export function setupLeaderboard({ document, onVisibility = () => {} }) {
  const $ = id => document.getElementById(id);
  const dialog = $('leaderboard-dialog');
  let uid = null, rows = [], developer = false, presence = null;
  $('leaderboard-open').addEventListener('click', () => {
    dialog.showModal(); draw(); onVisibility(true);
  });
  dialog.addEventListener('close', () => onVisibility(false));
  $('leaderboard-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close();
  });
  function draw() {
    if (!dialog.open) return;
    $('leaderboard-body').replaceChildren();
    const showCountry = rows.some(entry => countryLabel(entry.country));
    $('leaderboard-country').hidden = !showCountry;
    for (const entry of rows) {
      const row = document.createElement('tr');
      if (entry.uid === uid) row.classList.add('is-me');
      const values = [entry.rank, `${entry.name}${entry.uid === uid ? '（你）' : ''}`];
      if (showCountry) values.push(countryLabel(entry.country));
      values.push(entry.credits.toLocaleString('en-US'));
      for (const [index, value] of values.entries()) {
        const cell = document.createElement('td');
        if (index === 1) {
          const content = document.createElement('div'); content.className = 'leaderboard-player';
          const avatar = googleAvatar(entry.photoURL);
          if (avatar) {
            const img = document.createElement('img'); img.src = avatar; img.alt = ''; img.width = 28; img.height = 28;
            img.loading = 'lazy'; img.referrerPolicy = 'no-referrer';
            img.addEventListener('error', () => img.remove(), { once: true }); content.append(img);
          }
          const identity = document.createElement('div'); identity.className = 'leaderboard-identity';
          const name = document.createElement('span'); name.textContent = value; identity.append(name);
          if (developer) {
            const online = presence === null ? null : Object.values(presence[entry.uid] || {}).length > 0;
            const indicator = document.createElement('small');
            indicator.className = 'leaderboard-presence' + (online === true ? ' is-online' : '');
            indicator.textContent = online === null ? '◌ 狀態同步中' : online ? '● 在線' : '○ 離線';
            indicator.title = '僅開發者可見；玩家需載入新版，斷線判定可能稍有延遲。';
            identity.append(indicator);
          }
          content.append(identity); cell.append(content);
        } else cell.textContent = value;
        row.append(cell);
      }
      $('leaderboard-body').append(row);
    }
  }
  return {
    session(user) {
      uid = user?.uid || null; developer = user?.developer === true; rows = []; presence = null;
      $('leaderboard-body').replaceChildren();
      $('leaderboard-status').textContent = uid ? '排行榜載入中…' : '登入 Google 帳號後即可查看排行榜。'; draw();
    },
    presence(next) { presence = developer ? next : null; draw(); },
    update(next, error = '') {
      if (next) { rows = next; draw(); }
      $('leaderboard-status').textContent = error || (rows.length ? `前 ${rows.length} 位玩家 · 同分並列，後續名次跳號 · 0 分也列入排名` : '目前還沒有玩家紀錄。');
    },
  };
}
