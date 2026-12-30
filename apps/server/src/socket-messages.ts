import type { WebSocket } from 'ws';

interface Limits {
  frameBytes: number;
  pendingBytes: number;
  messagesPerSecond: number;
}

// Include the active handler and frames waiting for authorization or storage.
export function listenForMessages(socket: WebSocket, limits: Limits, handle: (raw: Buffer) => Promise<void>): void {
  let pendingBytes = 0;
  let pendingCount = 0;
  let windowStart = Date.now();
  let received = 0;
  let ordered = Promise.resolve();
  socket.on('message', (raw, isBinary) => {
    if (socket.readyState !== 1) return;
    if (isBinary || !Buffer.isBuffer(raw)) return socket.close(1003, 'Expected text');
    if (raw.length > limits.frameBytes) return socket.close(1009, 'Message too large');
    const now = Date.now();
    if (now - windowStart >= 1000) { windowStart = now; received = 0; }
    if (++received > limits.messagesPerSecond || pendingCount >= limits.messagesPerSecond || pendingBytes + raw.length > limits.pendingBytes) {
      return socket.close(1013, 'Server busy; reconnect later');
    }
    pendingCount++;
    pendingBytes += raw.length;
    ordered = ordered.then(async () => {
      try {
        if (socket.readyState === 1) await handle(raw);
      } catch {
        if (socket.readyState === 1) socket.close(1012, 'Service unavailable');
      } finally {
        pendingCount--;
        pendingBytes -= raw.length;
      }
    });
  });
}

export function send(socket: WebSocket, message: unknown): void {
  if (socket.readyState !== 1) return;
  const text = JSON.stringify(message);
  if (socket.bufferedAmount + Buffer.byteLength(text) > 8_000_000) {
    socket.close(1013, 'Slow connection; reconnect later');
    return;
  }
  socket.send(text);
}
