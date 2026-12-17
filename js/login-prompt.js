// Show our own dialog after Firebase resolves; OAuth starts only on a user click.
export function createLoginPrompt({ dialog, panel, opener, later }) {
  const show = () => { if (!dialog.open) dialog.showModal(); };
  opener.addEventListener('click', show);
  later.addEventListener('click', () => dialog.close());
  return {
    show,
    session(user, loading) {
      panel.hidden = !!user;
      opener.hidden = !!user;
      opener.disabled = !!loading;
      if (user) { if (dialog.open) dialog.close(); }
      else if (!loading) show();
    },
  };
}
