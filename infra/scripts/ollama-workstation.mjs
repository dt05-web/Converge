import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { model, path } from './ollama-relay.mjs';

const directory = join(process.env.LOCALAPPDATA, 'Converge', 'Ollama');
const keyPath = join(directory, 'workstation.pem');
if (process.argv.includes('--pair')) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const { privateKey } = generateKeyPairSync('ed25519');
  try {
    writeFileSync(keyPath, privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const key = createPublicKey(readFileSync(keyPath));
  console.log(key.export({ type: 'spki', format: 'der' }).toString('base64url'));
  process.exit(0);
}

const key = createPrivateKey(readFileSync(keyPath));
const origin = 'http://127.0.0.1:11434';
const url = 'wss://converge-test.onrender.com' + path;
const send = (socket, message) => socket.send(JSON.stringify(message));

async function checkModel() {
  const response = await fetch(origin + '/api/show', {
    method: 'POST', body: JSON.stringify({ model }), redirect: 'error', signal: AbortSignal.timeout(5000),
  });
  const info = await response.json();
  if (!response.ok || info.remote_model || info.remote_host || !info.model_info || !info.details) {
    throw new Error('Local model unavailable');
  }
}

async function run(socket, message, signal) {
  const { endpoint, body, id } = message;
  const request = JSON.parse(body);
  if (request.model !== model || !['/api/show', '/api/generate', '/v1/chat/completions'].includes(endpoint)) {
    throw new Error('Unexpected model or endpoint');
  }
  if (endpoint === '/api/show') {
    await checkModel();
    // The server only needs to know that an installed, non-cloud model passed.
    send(socket, { id, chunk: Buffer.from(JSON.stringify({ details: { family: 'qwen3' }, model_info: {} })).toString('base64') });
  } else {
    const response = await fetch(origin + endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal, redirect: 'error',
    });
    if (!response.ok) throw new Error('Ollama request failed');
    for await (const chunk of response.body) {
      if (socket.readyState !== WebSocket.OPEN || socket.bufferedAmount > 1024 * 1024) throw new Error('Relay closed');
      send(socket, { id, chunk: Buffer.from(chunk).toString('base64') });
    }
  }
  send(socket, { id, done: true });
}

async function connect() {
  try {
    await checkModel();
  } catch {
    console.info('Waiting for Ollama and ' + model);
    setTimeout(connect, 15000);
    return;
  }
  const socket = new WebSocket(url, { handshakeTimeout: 30000, maxPayload: 256 * 1024, perMessageDeflate: false });
  let job;
  let ready = false;
  const check = setInterval(() => checkModel().catch(() => socket.terminate()), 45000);
  socket.on('error', () => socket.terminate());
  socket.on('close', () => {
    clearInterval(check);
    job?.controller.abort();
    console.info('Disconnected. Retrying in 15 seconds.');
    setTimeout(connect, 15000);
  });
  socket.on('message', raw => {
    try {
      const message = JSON.parse(raw.toString());
      if (message.challenge && !ready) {
        const signature = sign(null, Buffer.from(message.challenge, 'base64url'), key);
        return send(socket, { signature: signature.toString('base64url') });
      }
      if (message.ready) {
        ready = true;
        console.info('Connected to Render with ' + model);
        return;
      }
      if (!ready) return socket.terminate();
      if (message.cancel) {
        if (job?.id === message.id) job.controller.abort();
        return;
      }
      if (job) return send(socket, { id: message.id, error: true });
      const controller = new AbortController();
      job = { id: message.id, controller };
      run(socket, message, AbortSignal.any([controller.signal, AbortSignal.timeout(180000)]))
        .catch(() => send(socket, { id: message.id, error: true }))
        .finally(() => { job = undefined; });
    } catch {
      socket.terminate();
    }
  });
}

await connect();
