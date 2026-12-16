// Presentation only. Recipient lookup and all score transfers require the backend.
export function createGiftUI({ document, state, search, send, onClose = () => {} }) {
  const $ = id => document.getElementById(id), dialog = $('gift-dialog');
  let recipient = null, step = 'search', busy = false, sequence = 0, timer, query = '', offset = 0, receipts = {}, sessionUid;
  const number = n => n.toLocaleString('en-US');
  const maximum = () => Math.floor(state().credits / 50) * 50;
  const amount = () => Number($('gift-amount').value);
  const valid = () => Number.isSafeInteger(amount()) && amount() >= 50 && amount() % 50 === 0 && amount() <= maximum();
  const message = text => { $('gift-status').textContent = text; };
  function stage(next) {
    step = next;
    for (const name of ['search','amount','confirm','success']) $('gift-' + name + '-step').hidden = next !== name;
    $('gift-progress').textContent = { search: '1 選朋友 → 2 選分數 → 3 確認', amount: '2 選分數 → 3 確認', confirm: '3 最後確認', success: '贈送完成' }[next];
    message(''); render();
  }
  function showRecipient() {
    $('gift-recipient-name').textContent = recipient?.name || '';
    $('gift-recipient-id').textContent = recipient ? '玩家編號：' + recipient.uid : '';
    $('gift-recipient').hidden = !recipient;
  }
  function renderHistory() {
    const list = $('gift-history'); list.replaceChildren();
    const rows = Object.values(receipts || {}).sort((a,b) => b.at-a.at).slice(0,20);
    for (const receipt of rows) {
      const li = document.createElement('li');
      const received = receipt.direction === 'received';
      li.textContent = `${received ? '收到 ' + receipt.senderName : '贈送給 ' + receipt.recipientName}　${received ? '+' : '−'}${number(receipt.amount)} 分`;
      const time = document.createElement('small');
      time.textContent = new Date(receipt.at).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit' });
      li.append(time); list.append(li);
    }
    if (!rows.length) { const li = document.createElement('li'); li.textContent = '還沒有贈送或收取紀錄。'; list.append(li); }
  }
  function render() {
    const current = state();
    $('gift-open').hidden = !current.ready || !current.enabled;
    $('gift-open').disabled = !current.connected || current.busy;
    if (!dialog.open) return;
    $('gift-balance').textContent = `可用 ${number(current.credits)} 分 · 最多可送 ${number(maximum())} 分`;
    $('gift-restriction').textContent = current.canSend ? '' : current.reason;
    $('gift-amount').max = maximum();
    $('gift-after').textContent = valid() ? `送出後剩下 ${number(current.credits - amount())} 分` : '請輸入 50 的倍數，且不可超過可用分數。';
    $('gift-next').disabled = busy || !current.canSend || !valid();
    $('gift-confirm-send').disabled = busy || !current.canSend || !valid();
    $('gift-close').disabled = busy;
    $('gift-confirm-send').textContent = busy ? '正在安全轉送…' : `確認贈送 ${number(amount() || 0)} 分`;
    $('gift-amount').disabled = busy;
    $('gift-confirm-summary').textContent = recipient && valid() ? `贈送 ${number(amount())} 分給「${recipient.name}」，完成後你將剩下 ${number(current.credits - amount())} 分。` : '積分已變更，請返回修改分數。';
  }
  async function find(more = false) {
    const request = ++sequence;
    if (!more) { offset = 0; query = $('gift-query').value.trim(); $('gift-results').replaceChildren(); }
    $('gift-more').hidden = true; message('正在搜尋玩家…');
    try {
      const result = await search(query, more ? offset + 20 : 0);
      if (request !== sequence || !dialog.open || step !== 'search') return;
      offset = result.offset;
      for (const player of result.players) {
        const button = document.createElement('button'); button.type = 'button'; button.className = 'gift-player';
        const avatar = document.createElement('span'); avatar.className = 'gift-player-avatar'; avatar.textContent = '●';
        if (/^https:\/\/[a-zA-Z0-9.-]+\.(googleusercontent|ggpht)\.com\//.test(player.photoURL || '')) {
          const img = document.createElement('img'); img.src = player.photoURL; img.alt = ''; img.referrerPolicy = 'no-referrer';
          img.addEventListener('error', () => img.remove()); avatar.append(img);
        }
        const label = document.createElement('span'); label.textContent = player.name;
        const id = document.createElement('small'); id.textContent = `${player.uid.slice(0,6)}…${player.uid.slice(-4)}`; label.append(id);
        button.append(avatar, label); button.addEventListener('click', () => {
          recipient = player; sequence++; showRecipient(); $('gift-amount').value = '50'; stage('amount'); $('gift-amount').focus();
        });
        $('gift-results').append(button);
      }
      $('gift-more').hidden = !result.hasMore;
      message(result.players.length ? '選擇一位朋友，下一步設定分數。' : '找不到玩家，試試其他名稱或玩家編號。新玩家最多約一分鐘後出現。');
    } catch (error) { if (request === sequence && dialog.open) message(error.message || '搜尋失敗，請再試一次。'); }
  }
  $('gift-open').addEventListener('click', () => {
    if ($('gift-open').disabled) return;
    recipient = null; $('gift-query').value = ''; showRecipient(); dialog.showModal(); stage('search'); renderHistory();
    $('gift-query').focus(); void find();
  });
  $('gift-query').addEventListener('input', () => { clearTimeout(timer); sequence++; timer = setTimeout(() => void find(), 800); });
  $('gift-query').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); clearTimeout(timer); void find(); } });
  $('gift-search-button').addEventListener('click', () => { clearTimeout(timer); void find(); });
  $('gift-more').addEventListener('click', () => void find(true));
  $('gift-amount').addEventListener('input', render);
  for (const delta of [-50, 50]) $(delta < 0 ? 'gift-minus' : 'gift-plus').addEventListener('click', () => {
    $('gift-amount').value = String(Math.max(50, Math.min(maximum(), (Number.isFinite(amount()) ? amount() : 50) + delta))); render();
  });
  for (const value of ['50','100','200','all']) $('gift-quick-' + value).addEventListener('click', () => { $('gift-amount').value = value === 'all' ? maximum() : value; render(); });
  $('gift-back-search').addEventListener('click', () => { recipient = null; showRecipient(); stage('search'); });
  $('gift-next').addEventListener('click', () => { if (valid() && state().canSend) stage('confirm'); });
  $('gift-back-amount').addEventListener('click', () => { if (!busy) stage('amount'); });
  $('gift-confirm-send').addEventListener('click', async () => {
    if (busy || !recipient || !valid() || !state().canSend) return;
    busy = true; render(); message('正在確認轉出與入帳，請稍候…');
    const sendingSession = sessionUid;
    try {
      const result = await send({ recipientUid: recipient.uid, amount: amount() });
      if (sendingSession !== sessionUid) return;
      $('gift-success-text').textContent = `已贈送 ${number(result.amount)} 分給 ${result.recipientName}。`;
      $('gift-success-number').textContent = `−${number(result.amount)}`;
      stage('success');
    } catch (error) { if (sendingSession === sessionUid) message(error.message || '回覆未確認，請重試同一筆；後端不會重複扣分。'); }
    finally { if (sendingSession === sessionUid) { busy = false; render(); } }
  });
  const close = () => { if (!busy) dialog.close(); };
  $('gift-close').addEventListener('click', close); $('gift-done').addEventListener('click', close);
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  dialog.addEventListener('close', () => { sequence++; clearTimeout(timer); onClose(); });
  return { render,
    session(uid) { if (sessionUid === uid) return; sessionUid = uid; busy = false; receipts = {}; sequence++; clearTimeout(timer); dialog.close(); },
    update(value) { receipts = value || {}; if (dialog.open) renderHistory(); },
  };
}
