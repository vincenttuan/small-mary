import { SYMBOLS, BOARD, STORAGE_KEY, initialState, restoreState, totalBet, setBet,
  clearBets, repeatBets, startSpin, settleSpin, collect, guess, updateRescue } from './core.js';

const $ = id => document.getElementById(id);
const format = n => n.toLocaleString('en-US');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let state = initialState();
let chip = 1;
let activeIndex = -1;
let animating = false;
let actionBusy = false;
let canStore = true;
let suppressStorageAnimation = false;

function storageWarning(text) {
  $('storage-warning').hidden = false;
  $('storage-warning').textContent = text;
}
function readState() {
  if (!canStore) return structuredClone(state);
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === null) return initialState();
    const saved = restoreState(raw);
    if (saved) return saved;
    storageWarning('存檔格式無法讀取，已重新開始。遊戲會從 1,000 分起玩。');
    return initialState();
  } catch {
    canStore = false;
    storageWarning('此瀏覽器目前無法儲存進度；關閉或重新整理頁面後，進度可能遺失。');
    return structuredClone(state);
  }
}
function saveState() {
  if (!canStore) return;
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
  catch {
    canStore = false;
    storageWarning('儲存空間無法使用，這次遊戲可繼續玩，但重新整理後可能遺失進度。');
  }
}

// All state changes re-read the latest save inside a cross-tab lock. Results are
// persisted before animation, and settlement uses a round + step identity.
async function change(operation) {
  const work = () => {
    const next = readState();
    const result = operation(next);
    updateRescue(next);
    state = next;
    saveState();
    render();
    return result;
  };
  if (navigator.locks) return navigator.locks.request('small-mary:state', work);
  return work();
}

const audio = new Map();
function playSound(name, loop = false) {
  if (!state.sound || document.hidden) return;
  try {
    let sound = audio.get(name);
    if (!sound) {
      sound = new Audio(`./assets/sounds/${name}.mp3`);
      sound.preload = 'auto';
      audio.set(name, sound);
    }
    sound.loop = loop;
    sound.volume = name === 'Run' ? .22 : .45;
    sound.currentTime = 0;
    const promise = sound.play();
    if (promise) promise.catch(() => {});
  } catch { /* A browser audio restriction must never interrupt a round. */ }
}
function stopSounds() {
  for (const sound of audio.values()) { sound.pause(); sound.currentTime = 0; }
}
function stopRun() { const sound = audio.get('Run'); if (sound) { sound.pause(); sound.currentTime = 0; } }

function boardPosition(index) {
  if (index < 7) return [1, index + 1];
  if (index < 13) return [index - 5, 7];
  if (index < 19) return [7, 19 - index];
  return [25 - index, 1];
}
const cells = BOARD.map((cell, i) => {
  const el = document.createElement('div');
  el.className = `cell${cell.small ? ' small' : ''}${cell.id === 'again' ? ' again' : ''}`;
  el.dataset.index = i;
  const [row, col] = boardPosition(i);
  el.style.gridRow = row;
  el.style.gridColumn = col;
  if (cell.id === 'again') {
    el.innerHTML = '<span class="again-icon" aria-hidden="true">↻</span><span class="again-label">再轉<br>一次</span>';
    el.setAttribute('aria-label', '免費再轉一次');
  } else {
    const symbol = SYMBOLS.find(s => s.id === cell.id);
    const multiplier = cell.small ? 2 : symbol.multiplier;
    el.innerHTML = `<img src="./assets/images/${symbol.file}.png" alt=""><span class="cell-multiplier">×${multiplier}</span>`;
    el.setAttribute('aria-label', `${cell.small ? '小' : ''}${symbol.name}，${multiplier} 倍`);
  }
  $('board').append(el);
  return el;
});

const betCards = SYMBOLS.map((symbol, i) => {
  const el = document.createElement('div');
  el.className = 'bet-card';
  el.innerHTML = `<button type="button" class="bet-add" data-symbol="${symbol.id}"><span class="bet-multiplier">×${symbol.multiplier}</span><img src="./assets/images/${symbol.file}.png" alt=""><span class="bet-name">${symbol.name}</span></button><div class="bet-value"><button type="button" class="bet-minus" aria-label="減少${symbol.name}押分">−</button><output aria-label="${symbol.name}押分">0</output></div>`;
  el.querySelector('.bet-add').addEventListener('click', () => act(() => change(s => setBet(s, i, chip))));
  el.querySelector('.bet-minus').addEventListener('click', () => act(() => change(s => setBet(s, i, -Math.min(chip, s.bets[i])))));
  $('bet-grid').append(el);
  const payout = document.createElement('div');
  payout.innerHTML = `<img src="./assets/images/${symbol.file}.png" alt="">${symbol.name}<strong>×${symbol.multiplier}</strong>`;
  $('rules-payouts').append(payout);
  return el;
});

function message(text, type = '') { $('status').textContent = text; $('status').className = `game-message ${type}`; }
function center(title, caption) { $('center-title').textContent = title; $('center-caption').textContent = caption; }
function highlight(index, winner = false) {
  cells.forEach((el, i) => { el.classList.toggle('active', i === index); el.classList.toggle('winner', i === index && winner); });
  activeIndex = index;
}
function render() {
  $('credits').textContent = format(state.credits);
  $('bonus').textContent = format(state.bonus);
  $('total-bet').textContent = totalBet(state);
  $('sound').setAttribute('aria-pressed', String(state.sound));
  $('sound-label').textContent = state.sound ? '音效開' : '音效關';
  $('sound-icon').textContent = state.sound ? '♫' : '♪';
  const locked = !!state.pending || !!state.bonus || animating || actionBusy;
  betCards.forEach((card, i) => {
    card.classList.toggle('selected', state.bets[i] > 0);
    card.querySelector('output').value = state.bets[i];
    const add = card.querySelector('.bet-add');
    add.disabled = locked;
    add.setAttribute('aria-label', `${SYMBOLS[i].name}，目前押 ${state.bets[i]} 分，增加 ${chip} 分`);
    card.querySelector('.bet-minus').disabled = locked || state.bets[i] === 0;
  });
  document.querySelectorAll('[data-chip]').forEach(button => {
    button.setAttribute('aria-pressed', String(Number(button.dataset.chip) === chip));
    button.disabled = locked;
  });
  $('clear').disabled = locked || !totalBet(state);
  $('repeat').disabled = locked || !state.previousBets.some(Boolean);
  $('spin').disabled = !!state.pending || animating || actionBusy || (!state.credits && !state.bonus);
  $('spin').classList.toggle('collect', !!state.bonus);
  $('spin-label').textContent = state.pending || animating ? '好運跑燈中…' : state.bonus ? `收下 ${format(state.bonus)} 分` : '開始跑燈';
  $('button-hint').textContent = state.bonus ? 'COLLECT' : 'SPIN';
  $('gamble-panel').hidden = !state.bonus || !!state.pending || animating;
  $('guess-count').textContent = `${state.guesses} / 3 次`;
  $('guess-small').disabled = $('guess-big').disabled = !state.bonus || state.guesses >= 3 || actionBusy || animating;
  $('rescue').hidden = state.rescueAt === null;
  if (state.rescueAt !== null) $('rescue-countdown').textContent = `${Math.max(0, Math.ceil((state.rescueAt - Date.now()) / 1000))} 秒後自動補充，繼續玩！`;
  $('round-count').textContent = `${state.round} 局`;
  const list = $('history'); list.replaceChildren();
  if (!state.history.length) {
    const empty = document.createElement('li'); empty.className = 'empty-history'; empty.textContent = '你的第一份好運，準備登場。'; list.append(empty);
  }
  for (const item of state.history) {
    const li = document.createElement('li');
    const round = document.createElement('span'); round.className = 'history-round'; round.textContent = `#${item.round}`;
    const label = document.createElement('span'); label.textContent = item.label;
    const win = document.createElement('span'); win.className = `history-win${item.win ? '' : ' zero'}`; win.textContent = item.win ? `+${format(item.win)}` : '未中獎';
    li.append(round, label, win); list.append(li);
  }
}

async function act(action, click = true) {
  if (actionBusy || animating) return;
  actionBusy = true;
  if (click) playSound('Click');
  render();
  try { await action(); }
  catch (error) { message(error.message || '這次操作未完成，請再試一次。', 'error'); }
  finally { actionBusy = false; render(); }
}
document.querySelectorAll('[data-chip]').forEach(button => button.addEventListener('click', () => {
  if (state.pending || state.bonus || actionBusy || animating) return;
  chip = Number(button.dataset.chip); playSound('Click'); render();
}));
$('clear').addEventListener('click', () => act(async () => { await change(clearBets); message('押分已清除，重新選擇幸運圖案。'); }));
$('repeat').addEventListener('click', () => act(async () => { await change(repeatBets); message('已放好上局押分，準備開始！'); }));
$('sound').addEventListener('click', async () => {
  await change(s => { s.sound = !s.sound; });
  if (state.sound) playSound('Click'); else stopSounds();
});

async function animateTo(target) {
  if (reducedMotion.matches || document.hidden) { highlight(target); await sleep(180); return; }
  const start = activeIndex < 0 ? 0 : activeIndex;
  const distance = (target - start + 24) % 24;
  const steps = 48 + distance;
  playSound('Run', true);
  for (let n = 1; n <= steps; n++) {
    if (document.hidden) { highlight(target); break; }
    highlight((start + n) % 24);
    const remaining = steps - n;
    const delay = remaining < 12 ? 45 + (12 - remaining) ** 2 * 1.6 : n < 8 ? 100 - n * 9 : 28;
    await sleep(delay);
  }
  stopRun();
  playSound('Ding');
}

async function animatePending() {
  if (animating || !state.pending) return;
  animating = true; render();
  try {
    while (state.pending) {
      const pending = { ...state.pending };
      $('draw-number').hidden = true;
      center(pending.step ? '好運，再來一次！' : '幸運正在路上', pending.step ? '免費再轉，保留本局押分' : '跟著光，等一個好結果');
      message(pending.step ? 'ONCE MORE！本次免費再轉，不再扣分。' : '跑燈中，祝你好運！');
      await animateTo(pending.index);
      const result = await change(s => settleSpin(s, pending.id, pending.step));
      if (result.kind === 'stale') { message('已同步另一個分頁的遊戲進度。'); break; }
      if (result.kind === 'again') { playSound('Bingo'); await sleep(reducedMotion.matches ? 120 : 650); continue; }
      highlight(pending.index, result.kind === 'win');
      if (result.kind === 'win') {
        playSound('Bingo'); center(`好手氣！＋${format(result.win)}`, result.label);
        message(`中了 ${result.label}！收下獎分，或挑戰猜大小。`, 'success');
      } else {
        playSound('NoBingo'); center('下一圈，好運見', result.label);
        message(`停在${result.label}，這次沒有押中，再試試手氣！`);
      }
    }
  } catch (error) {
    message(`遊戲已保留進度，請重新整理接續。${error.message || ''}`, 'error');
  } finally { stopRun(); animating = false; render(); }
}

$('spin').addEventListener('click', async () => {
  if (actionBusy || animating || state.pending) return;
  await act(async () => {
    if (state.bonus) {
      const { amount } = await change(collect);
      playSound('Bingo'); highlight(activeIndex);
      $('draw-number').hidden = true;
      center('好運，收進口袋', `已入帳 ${format(amount)} 分`);
      message(`已收下 ${format(amount)} 分！選好圖案，再來一局。`, 'success');
    } else { await change(s => startSpin(s)); }
  });
  if (state.pending) await animatePending();
});

async function onGuess(choice) {
  await act(async () => {
    const result = await change(s => guess(s, choice));
    $('draw-number').hidden = false;
    $('draw-number').textContent = result.number;
    if (result.won) {
      playSound('Bingo'); center('猜中了！獎分翻倍', `開出 ${result.number >= 5 ? '大' : '小'}`);
      message(state.guesses >= 3 ? `連過三關！請收下 ${format(state.bonus)} 分。` : `猜中！目前獎分 ${format(state.bonus)}，可收分或再挑戰。`, 'success');
    } else {
      playSound('NoBingo'); center('差一點，下次再來', `開出 ${result.number >= 5 ? '大' : '小'}，本次獎分歸零`);
      message('猜錯了，本次獎分歸零；原有積分不受影響。');
      highlight(activeIndex);
    }
  });
}
$('guess-small').addEventListener('click', () => onGuess('small'));
$('guess-big').addEventListener('click', () => onGuess('big'));

for (const id of ['help', 'full-rules']) $(id).addEventListener('click', () => $('rules-dialog').showModal());
$('close-rules').addEventListener('click', () => $('rules-dialog').close());
$('rules-dialog').addEventListener('click', event => {
  if (event.target === $('rules-dialog')) {
    const r = $('rules-dialog').getBoundingClientRect();
    if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) $('rules-dialog').close();
  }
});
document.addEventListener('keydown', event => {
  if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || $('rules-dialog').open || /INPUT|TEXTAREA|SELECT/.test(event.target.tagName)) return;
  if (event.code === 'Space') { event.preventDefault(); $('spin').click(); }
  if (/^[1-8]$/.test(event.key)) { event.preventDefault(); betCards[Number(event.key) - 1].querySelector('.bet-add').click(); }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopSounds();
  else { render(); if (state.pending && !animating && !actionBusy) animatePending(); }
});
window.addEventListener('storage', event => {
  if (event.key !== STORAGE_KEY && event.key !== null) return;
  state = readState();
  if (!state.sound) stopSounds();
  render();
  if (state.pending && !animating && !suppressStorageAnimation) animatePending();
  if (!state.pending && !animating) message('已同步另一個分頁的遊戲進度。');
});
window.addEventListener('pagehide', () => { stopSounds(); suppressStorageAnimation = true; });
window.addEventListener('pageshow', event => {
  suppressStorageAnimation = false;
  if (event.persisted) { state = readState(); render(); if (state.pending) animatePending(); }
});

state = readState();
updateRescue(state);
saveState();
render();
if (state.bonus) {
  center('你的好運，還在這裡', `${format(state.bonus)} 分等你收下`);
  message('已恢復上次待領獎分，可直接收分或繼續猜大小。', 'success');
}
if (state.pending) animatePending();
setInterval(async () => {
  if (document.hidden || actionBusy) return;
  if (state.rescueAt !== null && Date.now() >= state.rescueAt) {
    const granted = await change(s => updateRescue(s));
    if (granted) { message('小豬送來 60 分！選個圖案，再轉一回。', 'success'); playSound('Ding'); }
  } else if (state.rescueAt !== null) {
    $('rescue-countdown').textContent = `${Math.max(0, Math.ceil((state.rescueAt - Date.now()) / 1000))} 秒後自動補充，繼續玩！`;
  }
}, 1000);
