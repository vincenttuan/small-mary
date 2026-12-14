import { SYMBOLS, BOARD, STORAGE_KEY, initialState, restoreState, totalBet, totalStake, placeBet, BET_COST, unpaidBet, slotMultiplier,
  clearBets, repeatBets, startSpin, settleSpin, collect, guess, guessMultiplier, updateRescue } from './core.js?v=retro18';
import { playRunTimeline, wheelIndexAt } from './run-timing.js?v=retro11';
import { animateCollection } from './collection.js?v=retro20';

const $ = id => document.getElementById(id);
const format = n => n.toLocaleString('en-US');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let state = initialState();
let guessPreviewBonus = null;
let guessPreviewMultiplier = null;
let reminderDuringGuess = false;
let collectionPreview = null;
let collectionController = null;
let activeIndex = -1;
let animating = false;
let actionBusy = false;
let canStore = true;
let suppressStorageAnimation = false;

// Capture real user clicks before a button handler disables the controls.
// One touch produces one short pulse, independent of the sound setting.
document.addEventListener('click', event => {
  if (!event.isTrusted || document.hidden) return;
  const control = event.target?.closest?.('button, summary, [role="button"]');
  if (!control || control.matches(':disabled') || control.getAttribute('aria-disabled') === 'true') return;
  try { navigator.vibrate?.(20); }
  catch { /* Unsupported or blocked vibration must never interrupt a game action. */ }
}, { capture: true });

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
function getSound(name) {
  let sound = audio.get(name);
  if (!sound) {
    sound = new Audio(`./assets/sounds/${name}.mp3${name === 'Run' ? '?v=louder1' : ''}`);
    sound.preload = 'auto';
    sound.hidden = true;
    sound.dataset.sound = name;
    sound.setAttribute('aria-hidden', 'true');
    document.body.append(sound);
    audio.set(name, sound);
  }
  return sound;
}
function playSound(name, loop = false) {
  if (!state.sound || document.hidden) return;
  try {
    const sound = getSound(name);
    sound.loop = loop;
    sound.volume = name === 'Run' ? 1 : .45;
    sound.currentTime = 0;
    const promise = sound.play();
    if (promise) promise.catch(() => {});
  } catch { /* A browser audio restriction must never interrupt a round. */ }
}
function stopSounds({ keepRun = false } = {}) {
  for (const [name, sound] of audio) {
    if (keepRun && name === 'Run') continue;
    sound.pause(); sound.currentTime = 0;
  }
}
function syncWinReminder() {
  const awaitingGuess = state.bonus > 0 && !state.pending;
  const shouldPlay = state.sound && !document.hidden && (awaitingGuess || reminderDuringGuess);
  const sound = audio.get('Bingo2B');
  if (!shouldPlay) {
    if (sound) { sound.pause(); sound.currentTime = 0; }
  } else if (!sound || sound.paused) {
    playSound('Bingo2B', true);
  }
}
function stopRun() { audio.get('Run')?.pause(); }
function syncCollectionSound() {
  if (!collectionPreview) return;
  const sound = audio.get('uDo');
  if (!state.sound || document.hidden) {
    if (sound) { sound.pause(); sound.currentTime = 0; }
  } else if (!sound || sound.paused) playSound('uDo', true);
}

function boardPosition(index) {
  if (index < 7) return [1, index + 1];
  if (index < 13) return [index - 5, 7];
  if (index < 19) return [7, 19 - index];
  return [25 - index, 1];
}
const lamps = [];
const cells = BOARD.map((cell, i) => {
  const el = document.createElement('div');
  el.className = `cell${cell.small ? ' small' : ''}${cell.id === 'again' ? ' again' : ''}`;
  el.dataset.index = i;
  const [row, col] = boardPosition(i);
  el.style.top = `${(row - 1) * 100 / 7}%`;
  el.style.left = `${(col - 1) * 100 / 7}%`;
  if (cell.id === 'again') {
    el.setAttribute('aria-label', '免費再轉一次');
  } else {
    const symbol = SYMBOLS.find(s => s.id === cell.id);
    const multiplier = slotMultiplier(cell);
    el.setAttribute('aria-label', `${cell.small ? '小' : ''}${symbol.name}，每次 ${multiplier} 分`);
  }
  $('board').append(el);
  const lamp = document.createElement('span');
  lamp.className = 'square-light';
  const positions = [72, 102, 171, 240, 309, 378, 408];
  lamp.style.left = `${(positions[col - 1] - 12) / 480 * 100}%`;
  lamp.style.top = `${(positions[row - 1] - 12) / 480 * 100}%`;
  lamp.setAttribute('aria-hidden', 'true');
  $('board').append(lamp); lamps.push(lamp);
  return el;
});

function digits(element, value, minimum = 1, label = '') {
  const text = String(Math.max(0, Math.floor(value)));
  const key = `${text}:${minimum}:${label}`;
  if (element.dataset.display === key) return;
  element.dataset.display = key;
  element.dataset.value = text;
  element.setAttribute('aria-label', `${label}${text}`);
  const frames = text.padStart(minimum, ' ').split('');
  element.replaceChildren(...frames.map(char => {
    const span = document.createElement('span');
    span.className = 'digit'; span.setAttribute('aria-hidden', 'true');
    span.style.setProperty('--digit-position', `${char === ' ' ? 100 : Number(char) * 10}%`);
    return span;
  }));
}

function showGuessNumber(number, illuminate = false) {
  const big = illuminate && number >= 5;
  const small = illuminate && number < 5;
  $('big-light').classList.toggle('on', big);
  $('small-light').classList.toggle('on', small);
}

const betNotes = ['Do', 'Re', 'Mi', 'Fa', 'So', 'La', 'Si', 'uDo'];
const betCards = SYMBOLS.map((symbol, i) => {
  const el = document.createElement('div');
  el.className = 'bet-card';
  el.innerHTML = `<button type="button" class="bet-add" data-symbol="${symbol.id}" aria-label="${symbol.name}押分"></button><div class="bet-value"><output class="number-display" aria-label="${symbol.name}押分"></output></div>`;
  el.querySelector('.bet-add').addEventListener('click', () => act(
    () => change(s => placeBet(s, i)), betNotes[i]));
  $('bet-grid').append(el);
  const payout = document.createElement('div');
  payout.innerHTML = `<img src="./assets/images/${symbol.file}.png" alt="">${symbol.name}<strong>大 ${symbol.multiplier} 分</strong><strong>小 ${symbol.smallMultiplier} 分</strong>`;
  $('rules-payouts').append(payout);
  return el;
});

function message(text, type = '') { $('status').textContent = text; $('status').className = `game-message ${type}`; }
function center(title, caption) { $('center-title').textContent = title; $('center-caption').textContent = caption; }
function highlight(index, winner = false) {
  cells.forEach((el, i) => { el.classList.toggle('active', i === index); el.classList.toggle('winner', i === index && winner); });
  lamps.forEach((el, i) => el.classList.toggle('on', i === index));
  activeIndex = index;
}
function render() {
  digits($('credits'), collectionPreview?.credits ?? state.credits, 7, '目前積分 ');
  digits($('bonus'), collectionPreview?.bonus ?? guessPreviewBonus ?? state.bonus, 6, '本次獎分 ');
  digits($('draw-number'), guessPreviewMultiplier ?? guessMultiplier(state), 1, '本局獎分倍率 ');
  $('total-bet').textContent = totalStake(state);
  $('sound').setAttribute('aria-pressed', String(state.sound));
  $('sound-label').textContent = state.sound ? '音效開' : '音效關';
  $('sound-icon').textContent = state.sound ? '♫' : '♪';
  const locked = !!state.pending || !!state.bonus || animating || actionBusy;
  betCards.forEach((card, i) => {
    card.classList.toggle('selected', state.bets[i] > 0);
    digits(card.querySelector('output'), state.bets[i], 2, `${SYMBOLS[i].name}押注次數 `);
    const add = card.querySelector('.bet-add');
    add.disabled = locked;
    add.setAttribute('aria-label', `${SYMBOLS[i].name}，目前押 ${state.bets[i]} 次，增加 1 次並扣 ${BET_COST} 元`);
  });
  $('clear').disabled = locked || !totalBet(state);
  $('repeat').disabled = locked || !state.previousBets.some(Boolean);
  const canAffordBet = totalBet(state) > 0 && unpaidBet(state) <= state.credits;
  $('spin').disabled = !!state.pending || animating || actionBusy || (!state.bonus && !canAffordBet);
  $('spin').classList.toggle('collect', !!state.bonus || !!collectionPreview);
  $('spin').setAttribute('aria-label', collectionPreview ? 'Score 收分中' : state.pending || animating ? '跑燈中' : state.bonus ? `Score 收下 ${format(state.bonus)} 分` : 'Spin 開始跑燈');
  $('machine').classList.toggle('is-collecting', !!collectionPreview);
  $('gamble-panel').hidden = (!state.bonus && guessPreviewBonus === null) || !!state.pending || animating;
  $('guess-count').textContent = `已猜 ${state.bonus ? state.guesses : 0} 次 · 可繼續挑戰`;
  $('guess-small').disabled = $('guess-big').disabled = !state.bonus || actionBusy || animating;
  $('center-big').disabled = $('center-small').disabled = $('guess-big').disabled;
  $('machine').classList.toggle('can-guess', !$('guess-big').disabled && !state.lastGuess);
  if (guessPreviewBonus === null) showGuessNumber(state.lastGuess?.number ?? 0, !!state.lastGuess);
  $('rescue').hidden = state.rescueAt === null;
  if (state.rescueAt !== null) renderRescue();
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
  syncWinReminder();
  syncCollectionSound();
  const run = audio.get('Run');
  if (run) run.muted = !state.sound || document.hidden;
}

async function act(action, sound = 'Click') {
  if (actionBusy || animating) return;
  actionBusy = true;
  if (sound) playSound(sound);
  render();
  try { await action(); }
  catch (error) { message(error.message || '這次操作未完成，請再試一次。', 'error'); }
  finally { actionBusy = false; render(); }
}
$('clear').addEventListener('click', () => act(async () => { await change(clearBets); message('押分已清除，未開局的押分已退回。'); }));
$('repeat').addEventListener('click', () => act(async () => { await change(repeatBets); message('已放好上局押分，準備開始！'); }));
$('sound').addEventListener('click', async () => {
  await change(s => { s.sound = !s.sound; });
  if (state.sound) playSound('Click'); else stopSounds({ keepRun: !!state.pending });
});

async function animateTo(target) {
  const start = activeIndex < 0 ? 0 : activeIndex;
  stopSounds();
  const run = getSound('Run');
  run.volume = 1;
  run.muted = !state.sound || document.hidden;
  highlight(start);
  await playRunTimeline(run, progress => {
    if (!reducedMotion.matches || progress === 1) highlight(wheelIndexAt(start, target, progress));
  }, { onFallback: () => message('音效暫時無法播放，跑燈將以相同時長完成。') });
  playSound('Ding');
}

async function animatePending() {
  if (animating || !state.pending) return;
  animating = true; render();
  try {
    while (state.pending) {
      const pending = { ...state.pending };
      showGuessNumber(0);
      center(pending.step ? '好運，再來一次！' : '幸運正在路上', pending.step ? '免費再轉，保留本局押分' : '跟著光，等一個好結果');
      message(pending.step ? 'ONCE MORE！本次免費再轉，不再扣分。' : '跑燈中，祝你好運！');
      await animateTo(pending.index);
      const result = await change(s => settleSpin(s, pending.id, pending.step));
      if (result.kind === 'stale') { message('已同步另一個分頁的遊戲進度。'); break; }
      if (result.kind === 'again') { playSound('Bingo'); await sleep(reducedMotion.matches ? 120 : 650); continue; }
      highlight(pending.index, result.kind === 'win');
      if (result.kind === 'win') {
        center('比大小，累計倍率！', `贏得 ${format(result.win)} 分`);
        message(`中了 ${result.label}！按 Big／Small 比大小，或按 Score 收分。`, 'success');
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
      let amount;
      collectionController = new AbortController();
      try {
        ({ amount } = await change(s => {
          const credits = s.credits;
          const result = collect(s);
          collectionPreview = { bonus: result.amount, credits };
          return result;
        }));
        highlight(activeIndex);
        center('獎分入帳中', 'Bonus 每減 1 分，Credits 加 1 分');
        message('收分中…');
        if (!document.hidden && !reducedMotion.matches) {
          await animateCollection({ amount, credits: collectionPreview.credits,
            signal: collectionController.signal,
            onStep: values => {
              collectionPreview = values;
              digits($('bonus'), values.bonus, 6, '本次獎分 ');
              digits($('credits'), values.credits, 7, '目前積分 ');
            } });
        }
      } finally {
        collectionPreview = null;
        collectionController = null;
        const sound = audio.get('uDo');
        if (sound) { sound.pause(); sound.currentTime = 0; sound.loop = false; }
        render();
      }
      showGuessNumber(0);
      center('好運，收進口袋', `已入帳 ${format(amount)} 分`);
      message(`已收下 ${format(amount)} 分！本局押注已清空，請重新押注。`, 'success');
    } else { await change(s => startSpin(s)); }
  }, null);
  if (state.pending) await animatePending();
});

async function onGuess(choice) {
  await act(async () => {
    guessPreviewBonus = state.bonus;
    guessPreviewMultiplier = guessMultiplier(state);
    reminderDuringGuess = state.bonus > 0 && !state.pending;
    $('machine').classList.add('is-guessing');
    let result;
    try {
      result = await change(s => guess(s, choice));
      center(choice === 'big' ? '你選了 Big 大' : '你選了 Small 小', '比大小開獎中…');
      message('比大小開獎中…');
      if (!reducedMotion.matches && !document.hidden) {
        for (let i = 0; i < 14; i++) {
          showGuessNumber(i % 2 === 0 ? 9 : 0, true);
          await sleep(120 + i * 10);
          if (document.hidden) break;
        }
      }
    } finally {
      guessPreviewBonus = null;
      guessPreviewMultiplier = null;
      reminderDuringGuess = false;
      $('machine').classList.remove('is-guessing');
      render();
    }
    showGuessNumber(result.number, true);
    if (result.won) {
      center(`猜中了！倍率 ×${result.multiplier}`, `開出 ${result.number}（${result.number >= 5 ? '大' : '小'}）`);
      message(`開出 ${result.number}，猜中！Bonus ${format(result.previousBonus)} × ${result.multiplier}＝${format(state.bonus)} 分，可繼續比大小或按 Score 收分。`, 'success');
    } else {
      stopSounds(); playSound('NoBingo'); center('差一點，下次再來', `開出 ${result.number >= 5 ? '大' : '小'}，本次獎分歸零`);
      message(`開出 ${result.number}，猜錯了，本次獎分歸零，押注已清空。請重新押注。`);
      highlight(activeIndex);
    }
  }, choice === 'big' ? 'Ding4' : 'Ding2');
}
$('guess-small').addEventListener('click', () => onGuess('small'));
$('guess-big').addEventListener('click', () => onGuess('big'));
$('center-small').addEventListener('click', () => onGuess('small'));
$('center-big').addEventListener('click', () => onGuess('big'));

$('help').addEventListener('click', () => $('rules-dialog').showModal());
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
  const run = audio.get('Run');
  if (run) run.muted = !state.sound || document.hidden;
  if (document.hidden) { collectionController?.abort(); stopSounds({ keepRun: !!state.pending }); }
  else { render(); if (state.pending && !animating && !actionBusy) animatePending(); }
});
window.addEventListener('storage', event => {
  if (event.key !== STORAGE_KEY && event.key !== null) return;
  collectionController?.abort();
  state = readState();
  if (!state.sound) stopSounds({ keepRun: !!state.pending });
  render();
  if (state.pending && !animating && !suppressStorageAnimation) animatePending();
  if (!state.pending && !animating) message('已同步另一個分頁的遊戲進度。');
});
window.addEventListener('pagehide', () => { collectionController?.abort(); stopSounds(); suppressStorageAnimation = true; });
window.addEventListener('pageshow', event => {
  suppressStorageAnimation = false;
  if (event.persisted) { state = readState(); render(); if (state.pending) animatePending(); }
});

getSound('Run');
[...betNotes, 'Ding4', 'Ding2'].forEach(getSound);
state = readState();
updateRescue(state);
saveState();
render();
if (state.bonus) {
  center('比大小，累計倍率！', `${format(state.bonus)} 分等你收下`);
  message('已恢復待領獎分：按 Big／Small 比大小，或按 Score 收分。', 'success');
} else if (state.lastGuess) {
  center('差一點，下次再來', '本次獎分歸零');
}
if (state.pending) animatePending();
function renderRescue() {
  const remaining = Math.max(0, Math.ceil((state.rescueAt - Date.now()) / 1000));
  digits($('rescue-digits'), remaining, 2, '補分倒數 ');
  $('rescue-countdown').textContent = `${remaining} 秒後自動補充 60 分`;
}
setInterval(async () => {
  if (document.hidden || actionBusy) return;
  if (state.rescueAt !== null && Date.now() >= state.rescueAt) {
    const granted = await change(s => updateRescue(s));
    if (granted) { message('小豬送來 60 分！選個圖案，再轉一回。', 'success'); playSound('Ding'); }
  } else if (state.rescueAt !== null) {
    renderRescue();
  }
}, 1000);
