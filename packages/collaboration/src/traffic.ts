export type TrafficTotals = { bytesSent: number; bytesReceived: number };

/** Batch only display-metric notifications; packets and status events stay immediate. */
export function createTrafficCounter(notify: (totals: TrafficTotals) => void, interval = 200) {
  let bytesSent = 0, bytesReceived = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  function clearTimer() { if (timer !== undefined) clearTimeout(timer); timer = undefined; }
  function totals(): TrafficTotals { return { bytesSent, bytesReceived }; }

  return {
    record(direction: 'sent' | 'received', bytes: number) {
      if (disposed || !Number.isFinite(bytes) || bytes <= 0) return;
      if (direction === 'sent') bytesSent += bytes; else bytesReceived += bytes;
      if (timer === undefined) timer = setTimeout(() => {
        timer = undefined;
        if (!disposed) notify(totals());
      }, interval);
    },
    // A real status event includes all current counts in its new snapshot and
    // consumes the pending metric notification instead of delaying the status.
    takeTotals() { clearTimer(); return totals(); },
    destroy() { disposed = true; clearTimer(); },
  };
}
