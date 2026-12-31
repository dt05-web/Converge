import { createServer, request as forward } from 'node:http';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { buildApp, hashPassword, createAssistantProvider } from '../../apps/server/dist/app.js';
import { createRelay, model, path as relayPath } from './ollama-relay.mjs';

function isSocket(url) {
  const path = url.split('?')[0];
  return path === '/sync' || path === '/presence' || /^\/api\/documents\/[^/]+\/call\/socket$/.test(path);
}

export function createGateway(app, handle, relay) {
  const server = createServer((request, response) => {
    if (request.url.startsWith('/api/') || isSocket(request.url)) {
      app.routing(request, response);
      return;
    }
    handle(request, response).catch(() => {
      if (!response.headersSent) response.writeHead(500);
      response.end();
    });
  });
  server.on('upgrade', (request, socket, head) => {
    if (relay && request.url === relayPath) relay.upgrade(request, socket, head);
    else if (isSocket(request.url)) app.server.emit('upgrade', request, socket, head);
    else socket.destroy();
  });
  return server;
}

// Keep Next's bundled Yjs separate from the collaboration engine.
export async function startWeb() {
  const worker = new Worker(new URL('./render-web.mjs', import.meta.url), {
    execArgv: [],
    env: { NODE_ENV: 'production', PUBLIC_ORIGIN: process.env.PUBLIC_ORIGIN, ...(process.env.LIVEKIT_URL ? { LIVEKIT_URL: process.env.LIVEKIT_URL } : {}), NEXT_TELEMETRY_DISABLED: '1' },
  });
  const [port] = await once(worker, 'message');
  const handle = (request, response) => new Promise((resolve, reject) => {
    const upstream = forward({
      hostname: '127.0.0.1', port, method: request.method, path: request.url, headers: request.headers,
    }, result => {
      response.writeHead(result.statusCode, result.headers);
      result.on('error', reject);
      result.pipe(response);
      result.on('end', resolve);
    });
    upstream.on('error', reject);
    response.on('close', () => upstream.destroy());
    request.pipe(upstream);
  });
  return { worker, handle };
}

async function start() {
  const env = process.env;
  if (env.NODE_ENV !== 'production' || !env.RENDER_EXTERNAL_URL || !env.ASSET_DATA_DIR ||
      (!env.SMTP_HOST && env.CONVERGE_DISABLE_ASSET_WRITES !== '1')) {
    throw new Error('Render requires production configuration, storage and SMTP or demo mode.');
  }
  env.PUBLIC_ORIGIN = env.RENDER_EXTERNAL_URL;
  env.TRUST_PROXY = 'true';
  const relay = env.OLLAMA_BRIDGE_PUBLIC_KEY ? createRelay(env.OLLAMA_BRIDGE_PUBLIC_KEY) : undefined;
  const assistantProvider = relay && createAssistantProvider({
    name: 'local', runtime: 'ollama', model, timeoutMs: 120000,
    endpoint: 'http://127.0.0.1:11434/v1/chat/completions',
  }, relay.fetch);
  if (assistantProvider) {
    // Render and the workstation are distinct hosts. Require explicit consent
    // and keep personal memory out of prompts sent across the network.
    assistantProvider.remote = true;
    assistantProvider.available = relay.available;
  }
  const { app, config, db } = await buildApp({ assistantProvider });
  let web;
  let server;
  try {
    await app.ready();
    if (env.CONVERGE_DISABLE_ASSET_WRITES === '1' && !env.SMTP_HOST) {
      const accounts = [
        ['editor@converge.example', 'Editor', env.DEMO_EDITOR_PASSWORD],
        ['reviewer@converge.example', 'Reviewer', env.DEMO_REVIEWER_PASSWORD],
      ];
      if (accounts.some(([, , password]) => !password || password.length < 32 || password.length > 128) ||
          accounts[0][2] === accounts[1][2]) throw new Error('Set distinct random demo passwords.');
      for (const [email, name, password] of accounts) {
        await db.query(
          'INSERT INTO users(id,email,name,password_hash,email_verified_at) VALUES($1,$2,$3,$4,now()) ON CONFLICT(email) DO NOTHING',
          [randomUUID(), email, name, await hashPassword(password)],
        );
      }
    }
    web = await startWeb();
    server = createGateway(app, web.handle, relay);
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(config.port, '0.0.0.0', resolve);
    });
  } catch (error) {
    relay?.close();
    await web?.worker.terminate();
    await app.close();
    throw error;
  }
  let closing = false;
  async function shutdown() {
    if (closing) return;
    closing = true;
    relay?.close();
    server.close();
    await app.close();
    await web.worker.terminate();
  }
  web.worker.on('error', () => { process.exitCode = 1; });
  web.worker.on('exit', shutdown);
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await start();
