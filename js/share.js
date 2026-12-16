// Share only the public invitation, never the current URL or account data.
export const SHARE_URL = 'https://vincenttuan.github.io/small-mary/player.html?openExternalBrowser=1';
const description = document.getElementById('share-description').textContent.trim();
const invitation = `${description}\n\n${SHARE_URL}`;
const status = document.getElementById('share-status');
const text = document.getElementById('share-text');
const native = document.getElementById('share-native');
let noticeTimer;
text.value = invitation;
document.getElementById('share-line').href = `https://social-plugins.line.me/lineit/share?url=${encodeURIComponent(SHARE_URL)}&text=${encodeURIComponent(description)}`;
function announce(message, persistent = false) {
  clearTimeout(noticeTimer);
  status.textContent = message;
  if (!persistent) noticeTimer = setTimeout(() => { status.textContent = ''; }, 6000);
}
function manualCopy() {
  document.getElementById('share-details').open = true;
  text.focus(); text.select();
  announce('請長按選取的文字，或按 Ctrl／⌘＋C，複製介紹與連結。', true);
}
async function copyInvitation() {
  try {
    if (!navigator.clipboard?.writeText) { manualCopy(); return; }
    await navigator.clipboard.writeText(invitation);
    announce('介紹與連結已複製！可以貼到 LINE、FB 或 IG。');
  } catch { manualCopy(); }
}
document.getElementById('share-copy').addEventListener('click', copyInvitation);
native.addEventListener('click', async () => {
  if (!navigator.share) { await copyInvitation(); return; }
  native.disabled = true;
  try {
    await navigator.share({ title: '一起玩復古小瑪莉！', text: description, url: SHARE_URL });
    announce('分享選單已關閉，隨時可以再邀請朋友。');
  } catch (error) {
    if (error.name !== 'AbortError') manualCopy();
  } finally { native.disabled = false; }
});
document.querySelectorAll('#share-panel a').forEach(link => link.addEventListener('click', () => {
  try { navigator.vibrate?.(20); } catch { /* Vibration is optional. */ }
}));
