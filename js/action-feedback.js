// Start visual/audio feedback in the input event, while the server confirms.
// Neither animation completion nor a local preview authorizes a balance change.
export async function withImmediateFeedback({ confirm, animate, onWaiting = () => {} }) {
  const controller = new AbortController();
  let result, confirmed = false;
  const animation = Promise.resolve(animate({ signal: controller.signal, result: () => result }))
    .then(() => { if (!confirmed && !controller.signal.aborted) onWaiting(); });
  try {
    const confirmation = Promise.resolve().then(confirm).then(value => { result = value; confirmed = true; return value; });
    const [value] = await Promise.all([confirmation, animation]);
    return value;
  } catch (error) {
    controller.abort();
    await animation.catch(() => {});
    throw error;
  }
}
