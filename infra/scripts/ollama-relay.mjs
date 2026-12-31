import { createPublicKey, randomBytes, randomUUID, verify } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';

export const model = 'qwen3:4b-instruct';
export const path = '/ollama-relay';
const maxBytes = 256 * 1024;

// Only the authenticated workstation can receive requests. There is no public
// HTTP endpoint for inference and neither the prompts nor replies are logged.
export function createRelay(publicKey) {
  const key = createPublicKey({ key: Buffer.from(publicKey, 'base64url'), format: 'der', type: 'spki' });
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('Expected an Ed25519 relay key');
  const sockets = new WebSocketServer({ noServer: true, maxPayload: maxBytes, perMessageDeflate: false });
  let peer;
  let pending;
  function finish(error) {
    const job = pending;
    if (!job) return;
    pending = undefined;
    job.signal.removeEventListener('abort', job.cancel);
    if (error) job.stream.error(error);
    else job.stream.close();
  }
  sockets.on('connection', socket => {
    const challenge = randomBytes(32);
    const timeout = setTimeout(() => socket.terminate(), 8000);
    let heartbeat;
    let alive = true;
    socket.on('error', () => socket.terminate());
    socket.on('pong', () => { alive = true; });
    socket.on('close', () => {
      clearTimeout(timeout);
      clearInterval(heartbeat);
      if (peer !== socket) return;
      peer = undefined;
      finish(new Error('LOCAL_MODEL_UNAVAILABLE'));
      console.info('Ollama relay disconnected');
    });
    socket.send(JSON.stringify({ challenge: challenge.toString('base64url') }));
    socket.on('message', data => {
      try {
        const message = JSON.parse(data.toString());
        if (peer !== socket) {
          if (!message.signature || !verify(null, challenge, key, Buffer.from(message.signature, 'base64url'))) {
            return socket.terminate();
          }
          clearTimeout(timeout);
          if (peer) {
            finish(new Error('LOCAL_MODEL_UNAVAILABLE'));
            peer.terminate();
          }
          peer = socket;
          heartbeat = setInterval(() => {
            if (!alive) return socket.terminate();
            alive = false;
            socket.ping();
          }, 25000);
          socket.send(JSON.stringify({ ready: true }));
          console.info('Ollama relay connected');
          return;
        }
        if (!pending || message.id !== pending.id) return;
        if (message.error) return finish(new Error('LOCAL_MODEL_UNAVAILABLE'));
        if (message.done) return finish();
        const chunk = Buffer.from(message.chunk, 'base64');
        pending.bytes += chunk.length;
        if (pending.bytes > 1024 * 1024) return socket.terminate();
        pending.stream.enqueue(chunk);
      } catch {
        socket.terminate();
      }
    });
  });
  return {
    available: () => peer?.readyState === WebSocket.OPEN,
    upgrade: (request, socket, head) => sockets.handleUpgrade(request, socket, head, client => sockets.emit('connection', client)),
    close() {
      for (const socket of sockets.clients) socket.terminate();
      sockets.close();
    },
    async fetch(url, { signal, body }) {
      if (peer?.readyState !== WebSocket.OPEN || pending) throw new Error('LOCAL_MODEL_UNAVAILABLE');
      signal.throwIfAborted();
      const endpoint = new URL(url).pathname;
      if (!['/api/show', '/api/generate', '/v1/chat/completions'].includes(endpoint) || Buffer.byteLength(body) > maxBytes / 2) {
        throw new Error('LOCAL_CONTEXT_LIMIT');
      }
      const id = randomUUID();
      const cancel = () => {
        if (pending?.id !== id) return;
        if (peer?.readyState === WebSocket.OPEN) peer.send(JSON.stringify({ id, cancel: true }));
        finish(new Error('LOCAL_MODEL_UNAVAILABLE'));
      };
      const stream = new ReadableStream({
        start(controller) {
          pending = { id, stream: controller, bytes: 0, signal, cancel };
          signal.addEventListener('abort', cancel, { once: true });
          peer.send(JSON.stringify({ id, endpoint, body }));
        },
        cancel,
      });
      return new Response(stream, { headers: { 'Content-Type': JSON.parse(body).stream ? 'text/event-stream' : 'application/json' } });
    },
  };
}
