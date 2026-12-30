/** Coalesce pointer events without dropping the final position in a burst. */
export function createLatestPointerSender<T>(send: (value: T) => void, interval = 32) {
  let latest: T;
  let pending = false;
  let lastSent = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function flush() {
    timer = undefined;
    if (!pending) return;
    const remaining = interval - (performance.now() - lastSent);
    if (remaining > 0) { timer = setTimeout(flush, remaining); return; }
    pending = false;
    lastSent = performance.now();
    send(latest);
  }

  return {
    push(value: T) {
      latest = value; pending = true;
      if (timer === undefined) flush();
    },
    cancel() {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined; pending = false; lastSent = -Infinity;
    },
  };
}
