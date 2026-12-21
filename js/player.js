import { SYMBOLS, BOARD, initialState, totalBet, totalStake, BET_COST, unpaidBet, slotMultiplier,
  guessMultiplier } from './core.js?v=2a3b45974080f586';
import { playRunTimeline, liveWheel } from './run-timing.js?v=2a3b45974080f586';
import { bootAccountUI } from './account-ui.js?v=2a3b45974080f586';
import { createRewardNotice } from './reward-notice.js?v=2a3b45974080f586';
import { createGiftUI } from './gift-ui.js?v=2a3b45974080f586';
import { taipeiDay, hasCheckedIn } from './daily-check-in.js?v=2a3b45974080f586';
import { previewSelection, sameBetBalance } from './bet-selection.js?v=2a3b45974080f586';
import { withImmediateFeedback } from './action-feedback.js?v=2a3b45974080f586';
import { animateCollection, collectionTiming } from './collection.js?v=2a3b45974080f586';
import { createMusicPlayer, roundMusic } from './music.js?v=2a3b45974080f586';
import { registerUpdateGuard, flushAppUpdate } from './app-update.js?v=2a3b45974080f586';
import { setupPrediction, bestSelection } from './prediction.js?v=2a3b45974080f586';

const $ = id => document.getElementById(id);
const format = n => n.toLocaleString('en-US');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let state = initialState();
state.credits = 0;
let account = null, accountReady = false, connected = false;
let cloudRevision = -1, queuedCloud = null;
let guessPreviewBonus = null;
let guessPreviewMultiplier = null;
let guessInProgress = false;
let collectionPreview = null;
let collectionController = null;
let activeIndex = -1;
let animating = false;
let actionBusy = false;
let suppressStorageAnimation = false;
let selectedBets = null, preferredSound = null;
let spinInProgress = false, spinPreviewBets = null, spinPreviewHistory = null;
let renderedHistory = null;
const predictionUI = setupPrediction({ document, onOpen: () => playSound('Click') });
let dailyRecord = null, dailyEnabled = false, dailyBusy = false, serverClockOffset = 0;
let giftUI = null, giftsEnabled = false;
try { const saved = localStorage.getItem('small-mary:sound'); if (saved !== null) preferredSound = saved === 'true'; } catch {}
function displayState() { return previewSelection(state, selectedBets); }
function acceptState(next, revision) {
  if (!sameBetBalance(state, next)) selectedBets = null;
  state = next; cloudRevision = revision;
  if (preferredSound !== null) state.sound = preferredSound;
}
const music = createMusicPlayer({ onStatus({ status, track }) {
  $('machine').dataset.music = track || '';
  $('machine').dataset.musicStatus = status;
  const blocked = status === 'blocked' || status === 'error';
  $('music-retry').hidden = !blocked;
} });
const guessRun = music.createRunSound();
let rewardStorage;
try { rewardStorage = localStorage; } catch {}
const rewardNotice = createRewardNotice({ document, storage: rewardStorage,
  onPresented: receipt => { if (receipt.id === 'reopening-20261216') account?.dismissAnnouncement?.(); },
  onClosed: () => render(),
  reducedMotion: () => reducedMotion.matches, celebrate: () => {
    playSound('Ding4'); try { navigator.vibrate?.([30, 40, 30]); } catch {}
  } });

// Audio activation must happen during a real input event, before any await.
document.addEventListener('click', event => {
  if (event.isTrusted && !document.hidden && state.sound) music.unlock();
}, { capture: true });
document.addEventListener('keydown', event => {
  if (event.isTrusted && !event.repeat && !document.hidden && state.sound) music.unlock();
}, { capture: true });
$('music-retry').addEventListener('click', () => music.unlock());

function storageWarning(text) {
  $('storage-warning').hidden = false;
  $('storage-warning').textContent = text;
}
// Only server responses update the authoritative balance; previews are separate.
async function change(action, args = {}) {
  if (!accountReady || !account) throw new Error('請先登入 Google 帳號。');
  const changed = await account.change(action, args);
  acceptState(changed.state, changed.revision);
  render();
  return changed.result;
}

const audio = new Map();
function getSound(name) {
  let sound = audio.get(name);
  if (!sound) {
    sound = new Audio(`./assets/sounds/${name}.mp3?v=2a3b45974080f586`);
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
  music.setTrack(null);
  music.stopCollectionSounds();
  if (!keepRun) guessRun.pause();
  for (const [name, sound] of audio) {
    if (keepRun && name === 'Run') continue;
    sound.pause(); sound.currentTime = 0;
  }
}
function syncWinReminder() {
  if (!state.sound || document.hidden) music.stopCollectionSounds();
  guessRun.muted = !state.sound || document.hidden;
  music.setTrack(roundMusic({ sound: state.sound, hidden: document.hidden,
    bonus: collectionPreview ? 0 : state.bonus, pending: state.pending, guessing: guessInProgress || spinInProgress,
    collecting: !!collectionPreview }));
}
function stopRun() { audio.get('Run')?.pause(); }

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
  el.querySelector('.bet-add').addEventListener('click', () => localSelection(() => {
    const bets = [...displayState().bets]; bets[i]++; return bets;
  }, betNotes[i]));
  $('bet-grid').append(el);
  const payout = document.createElement('div');
  payout.innerHTML = `<img src="./assets/images/${symbol.file}.png?v=2a3b45974080f586" alt="">${symbol.name}<strong>大 ${symbol.multiplier} 分</strong><strong>小 ${symbol.smallMultiplier} 分</strong>`;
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
  account?.previewBets(displayState().bets);
  renderDailyCheckIn();
  giftUI?.render();
  const view = { ...displayState(), ...(spinPreviewBets ? { bets: spinPreviewBets } : {}) };
  digits($('credits'), collectionPreview?.credits ?? view.credits, 7, selectedBets ? '選取後可用積分 ' : '目前積分 ');
  digits($('bonus'), collectionPreview?.bonus ?? guessPreviewBonus ?? (spinInProgress ? 0 : state.bonus), 6, '本次獎分 ');
  digits($('draw-number'), guessPreviewMultiplier ?? guessMultiplier(state), 1, '本局獎分倍率 ');
  $('total-bet').textContent = totalStake(view);
  $('sound').setAttribute('aria-pressed', String(state.sound));
  $('sound-label').textContent = state.sound ? '音效開' : '音效關';
  $('sound-icon').textContent = state.sound ? '♫' : '♪';
  const unavailable = !accountReady || !connected;
  $('logout').disabled = actionBusy || animating || !!state.pending;
  const locked = unavailable || !!state.pending || !!state.bonus || animating || actionBusy;
  betCards.forEach((card, i) => {
    card.classList.toggle('selected', view.bets[i] > 0);
    digits(card.querySelector('output'), view.bets[i], 2, `${SYMBOLS[i].name}押注次數 `);
    const add = card.querySelector('.bet-add');
    add.disabled = locked || view.credits < BET_COST || view.bets[i] >= 99;
    add.setAttribute('aria-label', `${SYMBOLS[i].name}，目前押 ${view.bets[i]} 次，增加 1 次並扣 ${BET_COST} 分`);
  });
  $('clear').disabled = locked || !totalBet(view);
  $('repeat').disabled = locked || !state.previousBets.some(Boolean);
  $('best-selection').disabled = locked;
  const canAffordBet = totalBet(view) > 0 && unpaidBet(view) <= view.credits;
  $('spin').disabled = unavailable || !!state.pending || animating || actionBusy || (!state.bonus && !canAffordBet);
  $('spin').classList.toggle('collect', !!state.bonus || !!collectionPreview);
  $('spin').setAttribute('aria-label', collectionPreview ? 'Score 收分中' : state.pending || animating ? '跑燈中' : state.bonus ? `Score 收下 ${format(state.bonus)} 分` : 'Spin 開始跑燈');
  $('machine').classList.toggle('is-collecting', !!collectionPreview);
  $('gamble-panel').hidden = (!state.bonus && guessPreviewBonus === null) || !!state.pending || animating || spinInProgress;
  $('guess-count').textContent = `已猜 ${state.bonus ? state.guesses : 0} 次 · 可繼續挑戰`;
  $('guess-small').disabled = $('guess-big').disabled = unavailable || !state.bonus || actionBusy || animating;
  $('center-big').disabled = $('center-small').disabled = $('guess-big').disabled;
  $('machine').classList.toggle('can-guess', !$('guess-big').disabled && !state.lastGuess);
  if (guessPreviewBonus === null) showGuessNumber(state.lastGuess?.number ?? 0, !!state.lastGuess);
  $('exhausted').hidden = !accountReady || view.credits >= BET_COST || !!state.bonus || !!state.pending || !!totalBet(view) || !!collectionPreview;
  $('round-count').textContent = `${state.round} 局`;
  renderHistory(spinPreviewHistory ?? state.history);
  predictionUI.update(spinPreviewHistory ?? state.history, accountReady);
  syncWinReminder();
  const run = audio.get('Run');
  if (run) run.muted = !state.sound || document.hidden;
  rewardNotice.flush({ ready: accountReady && connected && !actionBusy && !animating && !state.pending &&
    !document.hidden && !$('rules-dialog').open && !$('leaderboard-dialog').open && !$('gift-dialog').open && !$('prediction-dialog').open, currentCredits: state.credits });
  flushAppUpdate();
}
function renderDailyCheckIn() {
  $('daily-panel').hidden = !accountReady || !dailyEnabled;
  const claimed = hasCheckedIn(dailyRecord, Date.now() + serverClockOffset);
  const unfinished = !!state.pending || !!state.bonus || totalBet(displayState()) > 0;
  $('daily-checkin').disabled = !accountReady || !connected || !dailyEnabled || claimed || actionBusy || animating || unfinished;
  $('daily-checkin').textContent = dailyBusy ? '正在確認打卡…' : claimed ? '✓ 今日已領取' : '🎁 每日打卡 ＋150';
  $('daily-hint').textContent = claimed ? '明天再來！台灣時間 00:00 換日' : unfinished ? '完成本局或清除押注後即可打卡' : '每天領一次，台灣時間 00:00 換日';
  $('daily-checkin').title = $('daily-hint').textContent;
}
function renderHistory(history) {
  if (history === renderedHistory) return;
  renderedHistory = history;
  const list = $('history'); list.replaceChildren();
  if (!history.length) {
    const empty = document.createElement('li'); empty.className = 'empty-history'; empty.textContent = '你的第一份好運，準備登場。'; list.append(empty);
  }
  for (const item of history) {
    const li = document.createElement('li');
    const round = document.createElement('span'); round.className = 'history-round'; round.textContent = `#${item.round}`;
    const label = document.createElement('span'); label.textContent = item.label;
    const win = document.createElement('span'); win.className = `history-win${item.win ? '' : ' zero'}`; win.textContent = item.win ? `+${format(item.win)}` : '未中獎';
    li.append(round, label, win); list.append(li);
  }
}

async function act(action, sound = 'Click') {
  if (actionBusy || animating || !accountReady || !connected || $('reward-dialog').open) return;
  actionBusy = true;
  if (sound) playSound(sound);
  render();
  try { await action(); }
  catch (error) { message(error.message || '這次操作未完成，請再試一次。', 'error'); }
  finally { actionBusy = false; applyQueuedCloud(); render(); }
}
function localSelection(select, sound = 'Click', success = '') {
  if (actionBusy || animating || !accountReady || !connected || state.pending || state.bonus || $('reward-dialog').open) return;
  try {
    const bets = select(); previewSelection(state, bets);
    selectedBets = [...bets]; playSound(sound); render();
    message(success || (totalBet(displayState()) ? '押注已選好，按 Spin 確認扣分並開始。未開局的選取可隨時清除。' : '押注已清除。'));
  } catch (error) { message(error.message, 'error'); }
}
$('clear').addEventListener('click', () => {
  localSelection(() => Array(8).fill(0));
  // Refund stakes reserved by an older client; new selections need no network.
  if (state.reservedBet > 0) void act(async () => { message('正在退回先前保留的押分…'); await change('clear'); });
});
$('repeat').addEventListener('click', () => localSelection(() => [...state.previousBets]));
$('best-selection').addEventListener('click', () => localSelection(
  () => bestSelection(state.history, state.credits + (state.reservedBet ?? 0)), 'Click',
  '已配置 50 分（10 次押注），取代原選取；每項最多 9 次。僅供參考，按 Spin 確認開局。'));
$('daily-checkin').addEventListener('click', async () => {
  if ($('daily-checkin').disabled || $('reward-dialog').open) return;
  dailyBusy = true;
  try {
    await act(async () => {
      message('正在確認今日打卡…');
      const result = await change('checkIn');
      dailyRecord = result; rewardNotice.daily(result);
      message('每日打卡成功，150 點已入帳！', 'success');
    });
  } finally { dailyBusy = false; renderDailyCheckIn(); }
});
$('sound').addEventListener('click', () => {
  if (!state.sound) music.unlock();
  preferredSound = state.sound = !state.sound;
  try { localStorage.setItem('small-mary:sound', String(preferredSound)); } catch {}
  render();
  if (state.sound) playSound('Click'); else stopSounds({ keepRun: !!state.pending || guessInProgress });
});

async function animateTo(target, signal) {
  const start = activeIndex < 0 ? 0 : activeIndex;
  stopSounds();
  const run = getSound('Run');
  run.volume = 1;
  run.muted = !state.sound || document.hidden;
  highlight(start);
  const position = liveWheel(start);
  await playRunTimeline(run, progress => {
    const index = position(progress, typeof target === 'function' ? target() : target);
    if (index !== null && (!reducedMotion.matches || progress === 1)) highlight(index);
    if (progress === 1 && index === null) { highlight(-1); message('正在等待伺服器確認結果…'); }
  }, { signal, onFallback: () => message('音效暫時無法播放，跑燈將以相同時長完成。') });
  if (!signal?.aborted) playSound('Ding');
}

async function animatePending(firstRun = null) {
  if (animating || actionBusy || !state.pending) return;
  if (state.pending.fastFlow && !actionBusy) {
    await act(async () => {
      await animateTo(state.pending.index);
      await playSelectedRound(null);
    }, null);
    return;
  }
  animating = true; render();
  try {
    while (state.pending) {
      const pending = { ...state.pending };
      showGuessNumber(0);
      center(pending.step ? '好運，再來一次！' : '幸運正在路上', pending.step ? '免費再轉，保留本局押分' : '跟著光，等一個好結果');
      message(pending.step ? 'ONCE MORE！本次免費再轉，不再扣分。' : '跑燈中，祝你好運！');
      if (firstRun) { await firstRun; firstRun = null; highlight(pending.index); }
      else await animateTo(pending.index);
      const result = await change('settle', { id: pending.id, step: pending.step });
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
  } finally { stopRun(); animating = false; applyQueuedCloud(); render(); }
}

async function playSelectedRound(bets) {
  let next = bets ? { action: 'playSelection', args: { bets } } : {
    action: 'continuePlay', args: { id: state.pending.id, step: state.pending.step },
  };
  try {
    while (next) {
      spinInProgress = true; spinPreviewBets = [...(bets ?? state.pending.bets)];
      spinPreviewHistory = state.history;
      center('幸運正在路上', next.action === 'continuePlay' ? '免費再轉，保留本局押分' : '正在確認押注');
      message('跑燈中，祝你好運！'); render();
      const command = next;
      const result = await withImmediateFeedback({
        confirm: () => change(command.action, command.args),
        animate: ({ signal, result: confirmed }) => animateTo(() => confirmed()?.index, signal),
        onWaiting: () => message('網路回覆較慢，正在等待已確認的開獎結果…'),
      });
      spinInProgress = false; spinPreviewBets = null; spinPreviewHistory = null;
      render(); highlight(result.index, result.kind === 'win');
      if (result.kind === 'win') {
        center('比大小，累計倍率！', `贏得 ${format(result.win)} 分`);
        message(`中了 ${result.label}！按 Big／Small 比大小，或按 Score 收分。`, 'success');
        next = null;
      } else if (result.kind === 'again') {
        playSound('Bingo'); message('ONCE MORE！本次免費再轉，不再扣分。');
        next = { action: 'continuePlay', args: { id: state.pending.id, step: state.pending.step } };
        bets = null;
      } else {
        playSound('NoBingo'); center('下一圈，好運見', result.label);
        message(`停在${result.label}，這次沒有押中，再試試手氣！`); next = null;
      }
    }
  } finally {
    spinInProgress = false; spinPreviewBets = null; spinPreviewHistory = null;
    stopRun(); render();
  }
}

$('spin').addEventListener('click', async () => {
  if (actionBusy || animating || state.pending) return;
  await act(async () => {
    if (state.bonus) {
      let amount;
      collectionController = new AbortController();
      const previewAmount = state.bonus, previewCredits = state.credits;
      collectionPreview = { bonus: previewAmount, credits: previewCredits };
      center('獎分入帳中', `收分速度 ×${collectionTiming(previewAmount).speed} · Bonus 轉入 Credits`);
      message('收分中…'); render();
      if (state.sound && !document.hidden) music.playCollectionSound('button');
      try {
        ({ amount } = await withImmediateFeedback({
          confirm: () => change('collect'),
          animate: ({ signal }) => {
            signal.addEventListener('abort', () => collectionController?.abort(), { once: true });
            if (document.hidden || reducedMotion.matches) {
              collectionPreview = { bonus: 0, credits: previewCredits + previewAmount };
              render(); return Promise.resolve();
            }
            return animateCollection({ amount: previewAmount, credits: previewCredits,
              signal: collectionController.signal,
              onStep: values => {
                collectionPreview = values;
                digits($('bonus'), values.bonus, 6, '本次獎分 ');
                digits($('credits'), values.credits, 7, '目前積分 ');
                // 7PK also sounds the initial meter reading before the first decrement.
                if (state.sound && !document.hidden) music.playCollectionSound('count');
                if (!values.bonus) syncWinReminder();
              } });
          },
          onWaiting: () => message('收分動畫完成，正在確認入帳…'),
        }));
        highlight(activeIndex);
      } catch (error) {
        music.stopCollectionSounds();
        throw error;
      } finally {
        collectionPreview = null;
        collectionController = null;
        render();
      }
      showGuessNumber(0);
      if (state.sound && !document.hidden) music.playCollectionSound('collect');
      center('好運，收進口袋', `已入帳 ${format(amount)} 分`);
      message(`已收下 ${format(amount)} 分！本局押注已清空，請重新押注。`, 'success');
    } else {
      const bets = [...displayState().bets];
      await playSelectedRound(bets);
    }
  }, null);
  if (state.pending) await animatePending();
});

async function onGuess(choice) {
  await act(async () => {
    guessPreviewBonus = state.bonus;
    guessPreviewMultiplier = guessMultiplier(state);
    guessInProgress = state.bonus > 0 && !state.pending;
    syncWinReminder();
    $('machine').classList.add('is-guessing');
    let result;
    try {
      center(choice === 'big' ? '你選了 Big 大' : '你選了 Small 小', '比大小開獎中…');
      message('比大小開獎中…');
      result = await withImmediateFeedback({
        confirm: () => change('guess', { choice }),
        animate: ({ signal, result: confirmed }) => playRunTimeline(guessRun, progress => {
          if (progress === 1) {
            const outcome = confirmed(); showGuessNumber(outcome?.number ?? 0, !!outcome);
          } else if (!reducedMotion.matches && !document.hidden) {
            const step = Math.floor(32 * (1 - (1 - progress) ** 1.5));
            showGuessNumber(step % 2 === 0 ? 9 : 0, true);
          }
        }, { signal, onFallback: () => message('音效暫時無法播放，比大小將以相同時長完成。') }),
        onWaiting: () => message('音樂播放完畢，正在等待伺服器確認結果…'),
      });
      showGuessNumber(result.number, true);
    } finally {
      guessRun.pause();
      guessPreviewBonus = null;
      guessPreviewMultiplier = null;
      guessInProgress = false;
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
    // Network scheduling handles any remaining cooldown during the next
    // animation. Confirmed results must not keep these controls disabled.
  }, choice === 'big' ? 'Ding4' : 'Ding2');
}
$('guess-small').addEventListener('click', () => onGuess('small'));
$('guess-big').addEventListener('click', () => onGuess('big'));
$('center-small').addEventListener('click', () => onGuess('small'));
$('center-big').addEventListener('click', () => onGuess('big'));

$('help').addEventListener('click', () => $('rules-dialog').showModal());
$('close-rules').addEventListener('click', () => $('rules-dialog').close());
for (const id of ['rules-dialog', 'leaderboard-dialog']) $(id).addEventListener('close', render);
$('rules-dialog').addEventListener('click', event => {
  if (event.target === $('rules-dialog')) {
    const r = $('rules-dialog').getBoundingClientRect();
    if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) $('rules-dialog').close();
  }
});
document.addEventListener('keydown', event => {
  if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.target.closest?.('#share-panel') || $('prediction-dialog').open || $('gift-dialog').open || $('reward-dialog').open || $('rules-dialog').open || $('leaderboard-dialog').open || /INPUT|TEXTAREA|SELECT/.test(event.target.tagName)) return;
  if (event.code === 'Space') { event.preventDefault(); $('spin').click(); }
  if (/^[1-8]$/.test(event.key)) { event.preventDefault(); betCards[Number(event.key) - 1].querySelector('.bet-add').click(); }
});
document.addEventListener('visibilitychange', () => {
  const run = audio.get('Run');
  if (run) run.muted = !state.sound || document.hidden;
  guessRun.muted = !state.sound || document.hidden;
  if (document.hidden) { collectionController?.abort(); stopSounds({ keepRun: !!state.pending || guessInProgress }); }
  else { render(); if (state.pending && !animating && !actionBusy) animatePending(); }
});
window.addEventListener('pagehide', () => { collectionController?.abort(); stopSounds(); suppressStorageAnimation = true; });
window.addEventListener('pageshow', event => {
  suppressStorageAnimation = false;
  if (event.persisted) { render(); if (accountReady && connected && state.pending) animatePending(); }
});

getSound('Run');
registerUpdateGuard(() => !actionBusy && !animating && !dailyBusy && !spinInProgress && !guessInProgress &&
  !collectionPreview && !state.pending && !state.bonus && totalBet(displayState()) === 0 &&
  !$('login').disabled && !$('login').dataset.authBusy && !document.querySelector('dialog[open]'));
[...betNotes, 'Ding4', 'Ding2'].forEach(getSound);
function giftingState() {
  const unfinished = !!state.pending || !!state.bonus || totalBet(displayState()) > 0;
  const reason = !connected ? '離線時不能贈送。' : unfinished ? '請先完成本局、收分或清除押注，再贈送。' : state.credits < 50 ? '至少需要 50 分才能贈送。' : '';
  return { ready: accountReady, enabled: giftsEnabled, connected, busy: actionBusy || animating,
    credits: state.credits, canSend: accountReady && connected && giftsEnabled && !actionBusy && !animating && !reason, reason };
}
giftUI = createGiftUI({ document, state: giftingState, search: (query, offset) => account.searchPlayers(query, offset), onClose: render,
  async send(args) {
    if (!giftingState().canSend) throw new Error(giftingState().reason || '目前無法贈送。');
    actionBusy = true; playSound('Click'); render();
    try { const result = await change('gift', args); playSound('Ding4'); return result; }
    finally { actionBusy = false; applyQueuedCloud(); render(); }
  },
});
render();
setInterval(renderDailyCheckIn, 30000);

function applyQueuedCloud() {
  if (!queuedCloud || actionBusy || animating) return;
  const update = queuedCloud; queuedCloud = null;
  if (update.revision <= cloudRevision) return;
  receiveCloud(update.state, update.revision);
}
function receiveCloud(next, revision) {
  if (revision < cloudRevision) return;
  if (actionBusy || animating) { queuedCloud = { state: next, revision }; return; }
  acceptState(next, revision); accountReady = true;
  $('storage-warning').hidden = true;
  render();
  if (state.bonus) {
    center('比大小，累計倍率！', `${format(state.bonus)} 分等你收下`);
    message('獎分已儲存：按 Big／Small 比大小，或按 Score 收分。', 'success');
  } else message('帳號進度已同步，點選水果押注。');
  if (state.pending && connected && !suppressStorageAnimation) animatePending();
}
bootAccountUI({
  onReady(service) { account = service; },
  onSession(user, loading) {
    giftUI.session(user?.uid || null);
    dailyRecord = null; dailyBusy = false;
    rewardNotice.session(user?.uid || null);
    accountReady = false; cloudRevision = -1; queuedCloud = null;
    selectedBets = null;
    spinInProgress = false; spinPreviewBets = null; spinPreviewHistory = null;
    collectionController?.abort(); stopSounds();
    state = initialState(); state.credits = 0;
    if (preferredSound !== null) state.sound = preferredSound;
    message(loading ? '正在讀取雲端餘額…' : '登入後開始遊戲，每個帳號首次 500 分。');
    render();
  },
  onState: receiveCloud,
  onRewards(rewards) { rewardNotice.update(rewards); },
  onGifts(receipts) { giftUI.update(receipts); rewardNotice.gifts(receipts); },
  onDaily(receipt) {
    dailyRecord = receipt || null;
    if (receipt?.day === taipeiDay(Date.now() + serverClockOffset)) rewardNotice.daily(receipt);
  },
  onClock(offset) { serverClockOffset = offset; renderDailyCheckIn(); },
  onService(status) { dailyEnabled = status?.dailyCheckInEnabled === true; giftsEnabled = status?.giftsEnabled === true; renderDailyCheckIn(); giftUI?.render(); },
  onConnection(online) {
    connected = online; render();
    if (online && accountReady && state.pending && !animating && !actionBusy) animatePending();
  },
  onError() {
    accountReady = false; render();
    storageWarning('雲端存檔暫時無法讀取，已暫停遊戲；餘額不會重設。');
  },
});
