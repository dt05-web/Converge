import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { parentPort } from 'node:worker_threads';
import next from 'next';

const web = next({ dev: false, dir: fileURLToPath(new URL('../../apps/web/', import.meta.url)) });
await web.prepare();
const server = createServer(web.getRequestHandler());
server.listen(0, '127.0.0.1', () => parentPort.postMessage(server.address().port));
